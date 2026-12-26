// npm run ml:eval -- [file.txt ...] [--synthetic] [--stress] [--details] [--candidates] [--json]
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { mlCutoffs, predictHybrid } from '../src/core/detection/ml/index.ts';
import { baselineSaysSensitive } from './baseline.ts';
import { syntheticCorpus } from './generate.ts';
import { evaluatePipeline } from './pipeline-eval.ts';
import { labelSnippet, parseSnippets, type Snippet } from './snippets.ts';
import { contextSnippets, stressSnippets } from './stress.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    details: { type: 'boolean' }, candidates: { type: 'boolean' },
    synthetic: { type: 'boolean' }, stress: { type: 'boolean' }, json: { type: 'boolean' },
    /** Allows the locked test. Use it once, in step 6 of ml/PLAN.md. */
    final: { type: 'boolean' },
  },
});

if (!values.final && positionals.some((name) => name.includes('locked-test'))) {
  throw new Error('locked-test.txt is only for the final choice in ml/PLAN.md. Add --final to score it.');
}

const reports: object[] = [];

function report(name: string, snippets: Snippet[]) {
  if (!snippets.length) throw new Error(`No ### snippets in ${name}`);
  const { details, ...result } = evaluatePipeline(snippets);
  const candidates = values.candidates ? evaluateCandidates(snippets) : undefined;
  if (values.json) {
    reports.push({ name, threshold: mlCutoffs.hide, ...result, candidates, details: values.details ? details : undefined });
    return;
  }
  const controls = result.snippets - result.positives;
  console.log(`\n${name} — ${result.snippets} snippets, ${result.marked} marked occurrences`);
  for (const mode of ['rules', 'model'] as const) {
    const r = result[mode];
    const label = mode === 'rules' ? 'Rules only' : `Rules + ML @ ${mlCutoffs.hide}`;
    console.log(
      `  ${label.padEnd(18)} ${r.masked}/${result.marked} fully masked, ${r.partial} partial, ${r.review} review only, ${r.missed} missed` +
      `  |  ${r.complete}/${result.positives} positive snippets fully masked` +
      (controls ? `, ${r.controlsMasked}/${controls} controls masked` : ''),
    );
    console.log(
      `  ${''.padEnd(18)} ${r.extraMasks} unmarked masks, ${r.extraReviews} unmarked suggestions, ${r.overreach} masks extending beyond marks`,
    );
  }
  console.log(`  ML gained ${result.gained} complete masks and lost ${result.lost}.`);
  const { noCandidate, gate, score, other } = result.misses;
  if (result.model.missed) {
    console.log(`  Misses by stage — no candidate ${noCandidate}, gate ${gate}, score ${score}, other ${other}`);
  }
  if (values.details) for (const note of details) console.log(`    ${note}`);
  if (!candidates) return;
  const { reachable, missed, lines, comparisons } = candidates;
  console.log(`  Candidate overlaps before review and expansion — ${reachable}/${missed} reachable after rules`);
  for (const c of comparisons) {
    const label = c.threshold === null ? 'Heuristic' : `Model @ ${c.threshold}`;
    const flagged = c.correct + c.falseAlarms;
    const precision = flagged ? `${c.correct}/${flagged} (${(100 * c.correct / flagged).toFixed(2)}%)` : '–';
    console.log(
      `    ${label.padEnd(13)} hits ${c.hits}/${missed}, precision ${precision}, ${(100 * c.falseAlarms / lines).toFixed(2)} false alarms per 100 lines` +
      `  |  unique per snippet with digits ${c.withDigits}, without ${c.withoutDigits}, unmarked ${c.unmarked}`,
    );
  }
}

/** Candidate overlaps are useful for comparing thresholds, but a hit can still leave text visible. */
function evaluateCandidates(input: Snippet[]) {
  const snippets = input.map((s) => labelSnippet(s));
  const missed = snippets.reduce((n, s) => n + s.missed.length, 0);
  const lines = snippets.reduce((n, s) => n + s.lines, 0);
  const reachable = snippets.reduce((n, s) => n + new Set(s.candidates.map((c) => c.hit).filter((h) => h >= 0)).size, 0);

  const rows = snippets.map((s) => s.candidates.map(({ candidate, hit }) => ({
    hit, value: candidate.value, heuristic: baselineSaysSensitive(candidate), score: predictHybrid(candidate),
  })));
  const comparisons = [null, 0.3, mlCutoffs.hide, 0.5, 0.7].map((threshold) => {
    let hits = 0, correct = 0, falseAlarms = 0, unmarked = 0;
    const distinct: Array<{ value: string; caught: boolean }> = [];
    for (const [i, snippet] of snippets.entries()) {
      const found = new Set<number>();
      const extra = new Set<string>();
      for (const row of rows[i]!) {
        const flagged = threshold === null ? row.heuristic : row.score >= threshold;
        if (!flagged) continue;
        if (row.hit >= 0) {
          found.add(row.hit);
          correct++;
        } else {
          extra.add(row.value);
          falseAlarms++;
        }
      }
      hits += found.size;
      unmarked += extra.size;
      const unique = new Map<string, boolean>();
      snippet.missed.forEach(({ value }, j) => unique.set(value, found.has(j) || !!unique.get(value)));
      for (const [value, caught] of unique) distinct.push({ value, caught });
    }
    const share = (digits: boolean) => {
      const subset = distinct.filter(({ value }) => /\d/.test(value) === digits);
      return subset.length ? `${subset.filter(({ caught }) => caught).length}/${subset.length}` : '–';
    };
    return { threshold, hits, correct, falseAlarms, unmarked, withDigits: share(true), withoutDigits: share(false) };
  });
  return { missed, lines, reachable, comparisons };
}

if (!positionals.length && !values.synthetic && !values.stress) positionals.push('dev.txt', 'challenge.txt');
for (const name of positionals) {
  const text = readFileSync(new URL(`./data/${name}`, import.meta.url), 'utf8').replace(/^# from: .*\n/gm, '');
  report(name, parseSnippets(text));
}
if (values.synthetic) report('Synthetic validation', syntheticCorpus().filter((_, i) => i % 5 === 0));
if (values.stress) {
  report('Multilingual stress test', stressSnippets());
  report('Nested JSON names', contextSnippets());
}
if (values.json) console.log(JSON.stringify(reports, null, 2));
