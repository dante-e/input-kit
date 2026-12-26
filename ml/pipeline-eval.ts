import { scoreContextGateSlice } from '../src/core/detection/ml/context-net.ts';
import { extractFeatures } from '../src/core/detection/ml/features.ts';
import { mlCutoffs, predictHybridProb } from '../src/core/detection/ml/index.ts';
import { CONTEXT_NET } from '../src/core/detection/ml/nn-weights.ts';
import { createDefaultCleanupOptions, runPipeline } from '../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules } from '../src/core/review.ts';
import type { SourceItem } from '../src/core/types.ts';
import { kindOf, type Kind } from './kinds.ts';
import { findingSpan, labelSnippet, overlaps, readAnnotations, type Snippet, type Span } from './snippets.ts';

type Outcome = 'masked' | 'partial' | 'review' | 'missed';

/** What happened to one marked value */
export interface ValueResult {
  at: string;
  kind: Kind;
  rules: Outcome;
  model: Outcome;
  stage?: 'noCandidate' | 'gate' | 'score' | 'other';
}

/** Multiple masks can cover one annotation. Spaces between labels do not expose any words. */
function covered(text: string, target: Span, spans: Span[]): boolean {
  let cursor = target.start;
  for (const span of spans) {
    if (!overlaps(span, target)) continue;
    if (text.slice(cursor, span.start).trim()) return false;
    cursor = Math.max(cursor, span.end);
  }
  return !text.slice(cursor, target.end).trim();
}

function outcome(text: string, value: Span, masks: Span[], reviews: Span[]): Outcome {
  if (covered(text, value, masks)) return 'masked';
  if (masks.some((m) => overlaps(m, value))) return 'partial';
  // A click must cover the whole value. A part of it is not enough.
  if (covered(text, value, reviews)) return 'review';
  return reviews.some((r) => overlaps(r, value)) ? 'partial' : 'missed';
}

/** Run one fresh workspace per snippet, exactly as if the user pasted and copied it. */
function run(source: SourceItem, experimentalMl: boolean) {
  const result = runPipeline({
    revision: 1, sources: [source], experimentalMl, outputFormat: 'plain',
    cleanup: createDefaultCleanupOptions(), rules: createEmptyReviewRules(),
    replacementMap: createEmptyReplacementMap(),
  });
  const masks: Span[] = [];
  const reviews: Span[] = [];
  const labels = result.outputHighlights.filter((h) => h.kind === 'masked');
  for (const finding of result.resolvedFindings) {
    if (finding.target !== 'content') continue; // Single-input output has no heading.
    const span = findingSpan(source.content, finding);
    if (finding.action === 'keep') {
      reviews.push(span);
      continue;
    }
    // Fail loudly if the transformation failed to emit a mask we would give credit for.
    const highlight = labels[masks.length];
    const emitted = highlight && result.outputText.slice(highlight.start, highlight.end);
    if (emitted !== finding.replacementLabel && emitted !== JSON.stringify(finding.replacementLabel)) {
      throw new Error(`${source.name}: output label mismatch at ${span.start}`);
    }
    masks.push(span);
  }
  if (labels.length !== masks.length) throw new Error(`${source.name}: unexpected labels in output`);
  return { masks, reviews };
}

function counts() {
  return {
    masked: 0, partial: 0, review: 0, missed: 0, complete: 0,
    extraMasks: 0, extraReviews: 0, overreach: 0, controlsMasked: 0,
    /** Needless suggestions: rows to click, snippets that have one, and the most rows in one snippet */
    reviewRows: 0, reviewSnippets: 0, reviewWorst: 0,
  };
}

/** Only inspect candidates for values still entirely missed after propagation and review. */
function missReason(snippet: ReturnType<typeof labelSnippet>, span: Span) {
  const index = snippet.missed.findIndex((s) => s.start === span.start);
  if (index < 0) return 'other';
  let stage: 'noCandidate' | 'gate' | 'score' = 'noCandidate';
  for (const { candidate, hit } of snippet.candidates) {
    if (hit !== index) continue;
    if (stage === 'noCandidate') stage = 'gate';
    const { value, leftCtx: left, rightCtx: right } = candidate;
    const features = Float32Array.from(extractFeatures(candidate));
    const gate = scoreContextGateSlice(CONTEXT_NET, left, 0, left.length, value, right, 0, right.length, features);
    if (gate < CONTEXT_NET.gateLogitThreshold) continue;
    if (predictHybridProb(left, value, right, features) >= mlCutoffs.hide) return 'other';
    stage = 'score';
  }
  return stage;
}

export function evaluatePipeline(snippets: Snippet[]) {
  const report = {
    snippets: snippets.length, positives: 0, marked: 0, gained: 0, lost: 0,
    rules: counts(), model: counts(),
    misses: { noCandidate: 0, gate: 0, score: 0, other: 0 },
    details: [] as string[],
    values: [] as ValueResult[],
  };
  for (const snippet of snippets) {
    const { source, spans, optional } = readAnnotations(snippet);
    const allowed = [...spans, ...optional].sort((a, b) => a.start - b.start);
    const { content, name } = source;
    const location = ({ start }: Span) => {
      const lines = content.slice(0, start).split('\n');
      return `${name}:${lines.length}:${lines.at(-1)!.length + 1}`;
    };
    if (spans.length > 0) report.positives++;
    report.marked += spans.length;
    const baseline: Outcome[] = [];
    let labeled: ReturnType<typeof labelSnippet> | undefined;
    for (const mode of ['rules', 'model'] as const) {
      const totals = report[mode];
      const { masks, reviews } = run(source, mode === 'model');
      if (!spans.length && masks.some((m) => !covered(content, m, allowed))) totals.controlsMasked++;
      const before = totals.masked;
      for (const [i, span] of spans.entries()) {
        const state = outcome(content, span, masks, reviews);
        totals[state]++;
        if (mode === 'rules') {
          baseline.push(state);
          continue;
        }
        const result: ValueResult = { at: location(span), kind: kindOf(content, span), rules: baseline[i]!, model: state };
        report.values.push(result);
        if (state === 'masked' && baseline[i] !== 'masked') report.gained++;
        if (state !== 'masked' && baseline[i] === 'masked') report.lost++;
        if (state === 'missed') {
          const why = missReason(labeled ??= labelSnippet(snippet), span);
          report.misses[why]++;
          result.stage = why;
          report.details.push(`${location(span)} missed (${why === 'noCandidate' ? 'no candidate' : why})`);
        } else if (state !== 'masked') {
          report.details.push(`${location(span)} ${state}`);
        }
      }
      if (spans.length && totals.masked - before === spans.length) totals.complete++;
      for (const mask of masks) {
        if (covered(content, mask, allowed)) continue;
        const issue = spans.some((s) => overlaps(s, mask)) ? 'overreach' : 'extraMasks';
        totals[issue]++;
        if (mode === 'model') report.details.push(`${location(mask)} ${issue === 'extraMasks' ? 'unmarked mask' : 'overreach'}`);
      }
      const rows = new Set<string>();
      for (const review of reviews) {
        if (allowed.some((s) => overlaps(s, review))) continue;
        totals.extraReviews++;
        rows.add(content.slice(review.start, review.end));
        if (mode === 'model') report.details.push(`${location(review)} unmarked suggestion`);
      }
      totals.reviewRows += rows.size;
      totals.reviewSnippets += Number(rows.size > 0);
      totals.reviewWorst = Math.max(totals.reviewWorst, rows.size);
    }
  }
  return report;
}
