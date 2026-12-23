import { createSource } from '../src/core/input.ts';
import { stripAnsiForScan } from '../src/core/cleanup.ts';
import { collectRuleFindings } from '../src/core/detection/orchestration.ts';
import { extractCandidates, type Candidate } from '../src/core/detection/ml/candidates.ts';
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

/** Keep the full annotations for scoring even when the rules cover some of them. */
export function readAnnotations({ name, text }: Snippet) {
  const spans: LabeledSnippet['missed'] = [];
  let content = '';
  for (const [i, part] of text.split(/«([^«»]*)»/).entries()) {
    if (/[«»]/.test(part)) throw new Error(`${name}: unmatched annotation`);
    if (i % 2 === 1) {
      if (!part.trim()) throw new Error(`${name}: empty annotation`);
      spans.push({ start: content.length, end: content.length + part.length, value: part });
    }
    content += part;
  }

  const source = createSource({ id: 's', name, content, origin: 'paste' });
  return { source, spans };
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

/** Training labels are token overlaps. Use the pipeline evaluator for whole-value masking. */
export function labelSnippet(snippet: Snippet): LabeledSnippet {
  const { source, spans } = readAnnotations(snippet);
  const { content, name } = source;
  const plain = source.jsonValid ? null : stripAnsiForScan(content);
  const input = plain ? { ...source, content: plain.text } : source;
  const { findings, regions } = collectRuleFindings([input], createEmptyReviewRules());
  const original = (s: Span) => plain ? plain.toOriginal(s.start, s.end) : s;
  const covered = findings.filter((f) => f.target === 'content').map((f) => original(findingSpan(content, f)));
  const missed = spans.filter((s) => !covered.some((f) => overlaps(s, f)));

  const candidates = extractCandidates(regions, findings)
    .filter((c) => c.region.target === 'content')
    .map((candidate) => {
      const { leaf } = candidate.region;
      const at = leaf ? jsonSpan(content, leaf, candidate) : original(candidate);
      return { candidate, hit: missed.findIndex((s) => overlaps(s, at)) };
    });
  return { name, lines: content.split('\n').length, missed, candidates };
}
