/** `npm run test:composition -- [depth] [filter] [limit]`: which nested formats leak or hide too much. */
import { createSource } from '../../src/core/input.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules } from '../../src/core/review.ts';
import { composedCases, type Case } from './cases.ts';

export function check(c: Case): { out: string; leaked: string[]; hidden: string[] } {
  const out = runPipeline({
    revision: 1,
    sources: [createSource({ id: 's', name: 'Input 1', content: c.text, origin: 'paste' })],
    rules: createEmptyReviewRules(), cleanup: createDefaultCleanupOptions(), outputFormat: 'plain',
    replacementMap: createEmptyReplacementMap(), experimentalMl: true,
  }).outputText;
  return { out, leaked: c.leaks.filter((s) => out.includes(s)), hidden: c.keeps.filter((s) => !out.includes(s)) };
}

const tally = (map: Map<string, number>, key: string): void => void map.set(key, (map.get(key) ?? 0) + 1);

if (process.argv[1]?.endsWith('report.ts')) {
  const matching = composedCases(Number(process.argv[2] ?? 2)).filter((c) => c.name.includes(process.argv[3] ?? ''));
  // An even sample. The step is odd, so that it does not skip the same wrapper each time.
  const step = Math.ceil(matching.length / Number(process.argv[4] ?? 3000)) | 1;
  const cases = matching.filter((_, i) => i % step === 0);
  const leaks = new Map<string, number>();
  const hides = new Map<string, number>();
  let leaky = 0;
  let hiding = 0;
  let broken = 0;
  const samples: string[] = [];
  for (const c of cases) {
    const began = performance.now();
    const { out, leaked, hidden } = check(c);
    const ms = performance.now() - began;
    if (ms > 250) console.log(`SLOW ${Math.round(ms)} ms, ${c.text.length} characters: ${c.name}`);
    const [payload, ...wrappers] = c.name.split(' < ');
    if (leaked.length) leaky++;
    if (hidden.length) hiding++;
    for (const s of leaked) tally(leaks, `${payload} [${s.slice(0, 20)}] in ${wrappers.at(-1) ?? 'nothing'}`);
    for (const s of hidden) tally(hides, `${payload} [${s.slice(0, 20)}] in ${wrappers.at(-1) ?? 'nothing'}`);
    let parses = true;
    try { JSON.parse(c.text); } catch { parses = false; }
    if (parses) try { JSON.parse(out); } catch { broken++; samples.push(`BROKEN JSON ${c.name}\n${out}`); }
    if ((leaked.length || hidden.length) && samples.length < 14) {
      samples.push(`${c.name}\n  leaked ${JSON.stringify(leaked)} hidden ${JSON.stringify(hidden)}\n  ${out.slice(0, 700)}`);
    }
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `  ${n}  ${k}`).join('\n');
  console.log(`${cases.length} cases: ${leaky} leak, ${hiding} hide too much, ${broken} broken JSON\nLeaks\n${top(leaks)}\nHidden\n${top(hides)}\n\n${samples.join('\n\n')}`);
}
