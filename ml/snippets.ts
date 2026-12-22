import { createSource } from '../src/core/input.ts';
import { collectRuleFindings } from '../src/core/detection/orchestration.ts';
import { extractCandidates, type Candidate } from '../src/core/detection/ml/candidates.ts';
import { createEmptyReviewRules } from '../src/core/review.ts';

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
      return { name: part.slice(0, newline).trim(), text: part.slice(newline + 1).trim() };
    });
}

/** Run the real app code over a snippet, so training sees exactly what the browser sees. */
export function labelSnippet({ name, text }: Snippet): LabeledSnippet {
  const spans: LabeledSnippet['missed'] = [];
  let content = '';
  for (const part of text.split(/(«[^»]*»)/)) {
    if (part.startsWith('«')) {
      const value = part.slice(1, -1);
      spans.push({ start: content.length, end: content.length + value.length, value });
      content += value;
    } else content += part;
  }

  const source = createSource({ id: 's', name, content, origin: 'paste' });
  if (source.content !== content) throw new Error(`${name}: createSource changed the text`);
  const { findings, regions } = collectRuleFindings([source], createEmptyReviewRules());
  const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) =>
    a.start < b.end && b.start < a.end;
  const missed = spans.filter((s) => !findings.some((f) => f.target === 'content' && overlaps(s, f)));

  const candidates = extractCandidates(regions, findings)
    .filter((c) => c.region.target === 'content')
    .map((candidate) => {
      const { leaf } = candidate.region;
      const offset = leaf ? leaf.rawStart + (leaf.type === 'string' ? 1 : 0) : 0;
      const at = { start: candidate.start + offset, end: candidate.end + offset };
      return { candidate, hit: missed.findIndex((s) => overlaps(s, at)) };
    });
  return { name, lines: content.split('\n').length, missed, candidates };
}
