// Scores the current features on real logs, averaged over 12 practice sets, so luck shows.
// Usage: tsx ml/bench/average.ts real-dev real-dev2 dev && uv run ml/bench/average.py [-v]
import { readFileSync, writeFileSync } from 'node:fs';
import { extractFeatures } from '../../src/core/detection/ml/features.ts';
import { labelSnippet, parseSnippets } from '../snippets.ts';
import { baselineSaysSensitive } from '../baseline.ts';
import { generateSnippets } from '../generate.ts';
const out: any = { sets: {}, train: [] };
for (const f of process.argv.slice(2)) {
  const ss = parseSnippets(readFileSync(new URL('../data/' + f + '.txt', import.meta.url), 'utf8').replace(/^# from: .*\n/gm, '')).map(labelSnippet);
  const values = [...new Set(ss.flatMap((s) => s.missed.map((m) => s.name + ' ' + m.value)))];
  out.sets[f] = { values, rows: ss.flatMap((s) => s.candidates.map((c) => ({ x: extractFeatures(c.candidate), hit: c.hit >= 0 ? values.indexOf(s.name + ' ' + s.missed[c.hit]!.value) : -1, id: s.name + ' ' + c.candidate.key + ' → ' + c.candidate.value, base: baselineSaysSensitive(c.candidate) }))) };
}
for (let seed = 1; seed <= 12; seed++) out.train.push(generateSnippets(4000, seed).map(labelSnippet).flatMap((s, i) => s.candidates.map((c) => [...extractFeatures(c.candidate), c.hit >= 0 ? 1 : 0, i])));
writeFileSync(new URL('../out/average.json', import.meta.url), JSON.stringify(out));
