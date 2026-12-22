// Step 3: compare the model with the hand-written baseline.
// Usage: tsx ml/evaluate.ts [--details] [data file, default dev.txt]
import { readFileSync } from 'node:fs';
import { ML_THRESHOLD, predictHybrid } from '../src/core/detection/ml/index.ts';
import type { Candidate } from '../src/core/detection/ml/candidates.ts';
import { baselineSaysSensitive } from './baseline.ts';
import { labelSnippet, parseSnippets } from './snippets.ts';

const name = process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? 'dev.txt';
const file = readFileSync(new URL(`./data/${name}`, import.meta.url), 'utf8').replace(/^# from: .*\n/gm, '');
const snippets = parseSnippets(file).map(labelSnippet);
const score = (c: Candidate) => predictHybrid(c);

const missed = snippets.reduce((n, s) => n + s.missed.length, 0);
const lines = snippets.reduce((n, s) => n + s.lines, 0);
const reachable = snippets.reduce((n, s) => n + new Set(s.candidates.map((c) => c.hit).filter((h) => h >= 0)).size, 0);
console.log(`\n${name}: ${snippets.length} snippets, ${lines} lines, ${missed} sensitive values the rules miss`);
console.log(`Reachable by the candidate finder: ${reachable}/${missed}\n`);

const missedValues = [...new Set(snippets.flatMap((s) => s.missed.map((m) => `${s.name} ${m.value}`)))];

function report(name: string, flag: (c: Candidate) => boolean, details = false): void {
  let caught = 0;
  let correct = 0;
  let falseAlarms = 0;
  // Logs repeat themselves, so also count each value once per source.
  const caughtValues = new Set<string>();
  const flaggedHarmless = new Set<string>();
  const notes: string[] = [];
  for (const s of snippets) {
    const hits = new Set<number>();
    for (const { candidate, hit } of s.candidates) {
      if (!flag(candidate)) continue;
      if (hit >= 0) {
        hits.add(hit);
        caughtValues.add(`${s.name} ${s.missed[hit]!.value}`);
        correct++;
      } else {
        falseAlarms++;
        flaggedHarmless.add(`${s.name} ${candidate.value}`);
        notes.push(`  false alarm  ${s.name}: ${candidate.key || '(no key)'} → ${candidate.value}`);
      }
    }
    caught += hits.size;
    s.missed.forEach((m, i) => {
      if (!hits.has(i)) notes.push(`  missed       ${s.name}: ${m.value}`);
    });
  }
  const precision = correct + falseAlarms ? correct / (correct + falseAlarms) : 0;
  console.log(
    `${name.padEnd(18)} caught ${`${caught}/${missed}`.padEnd(6)} precision ${(precision * 100).toFixed(0).padStart(3)}%   false alarms per 100 lines ${((falseAlarms / lines) * 100).toFixed(1)}`,
  );
  const share = (test: (value: string) => boolean) => {
    const all = missedValues.filter((v) => test(v.slice(v.indexOf(' ') + 1)));
    return `${all.filter((v) => caughtValues.has(v)).length}/${all.length}`;
  };
  console.log(
    `${''.padEnd(18)} each value once: caught ${share(() => true)} (with digits ${share((v) => /\d/.test(v))}, without ${share((v) => !/\d/.test(v))}), harmless flagged ${flaggedHarmless.size}`,
  );
  if (details) console.log(notes.join('\n'));
}

const details = process.argv.includes('--details');
report('Baseline rules', baselineSaysSensitive, details);
report(`Model @ ${ML_THRESHOLD}`, (c) => score(c) >= ML_THRESHOLD, details);
for (const t of [0.5, 0.7]) report(`Model @ ${t}`, (c) => score(c) >= t);
