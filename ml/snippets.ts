import { createSource } from '../src/core/input.ts';
import { stripAnsiForScan } from '../src/core/cleanup.ts';
import { detectAllFindings } from '../src/core/detection/orchestration.ts';
import { extractCandidates, type Candidate } from '../src/core/detection/ml/candidates.ts';
import type { SearchRegion } from '../src/core/detection/shared.ts';
import { createEmptyReviewRules } from '../src/core/review.ts';
import type { JsonSpanInfo, RawFinding } from '../src/core/types.ts';

export interface Span {
  start: number;
  end: number;
}

/** Text where «these marks» surround each value that should be caught. */
export interface Snippet {
  name: string;
  text: string;
}

export interface LabeledSnippet {
  name: string;
  lines: number;
  /** Sensitive values the current rules miss */
  missed: Array<{ start: number; end: number; value: string }>;
  /** Everything the model would score, with the index of the missed value it hits (-1 = harmless) */
  candidates: Array<{ candidate: Candidate; hit: number }>;
}

/** Split a data file into snippets at each `### file-name` line. */
export function parseSnippets(file: string): Snippet[] {
  return file
    .split(/^### /m)
    .slice(1)
    .map((part) => {
      const newline = part.indexOf('\n');
      const name = part.slice(0, newline).trim();
      if (newline < 0 || !name) throw new Error('Expected a ### filename followed by snippet text');
      return { name, text: part.slice(newline + 1).trim() };
    });
}

/**
 * Keep the full annotations for scoring even when the rules cover some of them.
 * ⟦These marks⟧ surround a judgment call, such as a server name: masking it and leaving it both pass.
 */
export function readAnnotations({ name, text }: Snippet) {
  const spans: LabeledSnippet['missed'] = [];
  const optional: Span[] = [];
  let content = '';
  for (const part of text.split(/(«[^«»⟦⟧]*»|⟦[^«»⟦⟧]*⟧)/)) {
    const marked = /^[«⟦]/.test(part) && /[»⟧]$/.test(part);
    const value = marked ? part.slice(1, -1) : part;
    if (/[«»⟦⟧]/.test(value)) throw new Error(`${name}: unmatched annotation`);
    if (marked) {
      if (!value.trim()) throw new Error(`${name}: empty annotation`);
      const span = { start: content.length, end: content.length + value.length };
      if (part[0] === '«') spans.push({ ...span, value });
      else optional.push(span);
    }
    content += value;
  }

  const source = createSource({ id: 's', name, content, origin: 'paste' });
  return { source, spans, optional };
}

export const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

/** Annotations use raw UTF-16 offsets. Each JSON escape yields one decoded code unit. */
function jsonSpan(text: string, leaf: Pick<JsonSpanInfo, 'rawStart' | 'rawEnd' | 'decodedValue'>, span: Span): Span {
  const quoted = text[leaf.rawStart] === '"';
  const base = leaf.rawStart + Number(quoted);
  const offset = (index: number) => {
    if (!quoted || leaf.rawEnd - leaf.rawStart === leaf.decodedValue.length + 2) return base + index;
    let raw = base;
    for (let i = 0; i < index; i++) {
      raw += text[raw] === '\\' ? (text[raw + 1] === 'u' ? 6 : 2) : 1;
    }
    return raw;
  };
  return { start: offset(span.start), end: offset(span.end) };
}

export function findingSpan(content: string, finding: RawFinding): Span {
  const info = finding.jsonInfo;
  if (!info) return { start: finding.start, end: finding.end };
  return jsonSpan(content, info, {
    start: info.innerStart ?? 0,
    end: info.innerEnd ?? info.decodedValue.length,
  });
}

/**
 * Training labels are token overlaps. Use the pipeline evaluator for whole-value masking.
 * `hit` marks the values that the app misses without the model. For training, `early` also marks the
 * values that a rule finds only after the model has run, and `all` marks every sensitive value.
 */
export function labelSnippet(snippet: Snippet, mark: 'missed' | 'early' | 'all' = 'missed'): LabeledSnippet {
  const { source, spans, optional } = readAnnotations(snippet);
  const { content, name } = source;
  const plain = source.jsonValid ? null : stripAnsiForScan(content);
  // Everything the app finds without the model, and the text and finds that the model gets.
  let regions: SearchRegion[] = [];
  let existing: RawFinding[] = [];
  const findings = detectAllFindings([source], createEmptyReviewRules(), {
    experimentalMl: false,
    _onModelInput: (...input) => [regions, existing] = input,
  });
  const original = (s: Span) => plain ? plain.toOriginal(s.start, s.end) : s;
  const notFound = (found: RawFinding[], toSpan: (f: RawFinding) => Span) => {
    const covered = found.filter((f) => f.target === 'content' && !f.needsReview).map(toSpan);
    return spans.filter((s) => !covered.some((f) => overlaps(s, f)));
  };
  const missed = notFound(findings, (f) => findingSpan(content, f));

  const wanted = mark === 'all' ? spans
    : mark === 'early' ? notFound(existing, (f) => original(findingSpan(content, f)))
    : missed;
  const candidates = extractCandidates(regions, mark === 'all' ? [] : existing)
    .filter((c) => c.region.target === 'content')
    .flatMap((candidate) => {
      const { leaf } = candidate.region;
      const at = leaf ? jsonSpan(content, leaf, candidate) : original(candidate);
      const hit = wanted.findIndex((s) => overlaps(s, at));
      // Judgment calls, and sensitive values that a rule finds later, must not count as harmless.
      return hit < 0 && [...optional, ...spans].some((s) => overlaps(s, at)) ? [] : [{ candidate, hit }];
    });
  return { name, lines: content.split('\n').length, missed, candidates };
}
