// Step 1: make training snippets, run the app's own feature + context code on them, write CSV + JSONL.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { FEATURE_NAMES, extractFeatures } from '../src/core/detection/ml/features.ts';
import { boundaryCorpus, syntheticCorpus, TRAINING_LOGS } from './generate.ts';
import { labelSnippet, parseSnippets, type Snippet } from './snippets.ts';

function toCsv(snippets: Snippet[]): string {
  const rows = [[...FEATURE_NAMES, 'label', 'snippet'].join(',')];
  snippets.map(labelSnippet).forEach((snippet, i) => {
    for (const { candidate, hit } of snippet.candidates) {
      rows.push([...extractFeatures(candidate), hit >= 0 ? 1 : 0, i].join(','));
    }
  });
  return rows.join('\n') + '\n';
}

function toJsonlRows(
  snippets: Snippet[],
  startSnippetId: number,
  weight: number,
  group: string,
): string[] {
  const lines: string[] = [];
  snippets.map(labelSnippet).forEach((snippet, idx) => {
    const sid = startSnippetId + idx;
    const src = `${group}:${snippet.name}`;
    for (const { candidate, hit } of snippet.candidates) {
      lines.push(
        JSON.stringify({
          l: candidate.leftCtx,
          v: candidate.value,
          r: candidate.rightCtx,
          f: extractFeatures(candidate),
          y: hit >= 0 ? 1 : 0,
          s: sid,
          w: weight,
          g: group,
          src,
        }),
      );
    }
  });
  return lines;
}

const synSnippets = syntheticCorpus();
const bndSnippets = boundaryCorpus();
const devSnippets = parseSnippets(readFileSync(new URL('./data/dev.txt', import.meta.url), 'utf8'));

mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
const trainCsv = toCsv(synSnippets);
const devCsv = toCsv(devSnippets);
writeFileSync(new URL('./out/train.csv', import.meta.url), trainCsv);
writeFileSync(new URL('./out/dev.csv', import.meta.url), devCsv);

// ContextNet + GBDT training set: synthetic + contrastive boundary corpus + local real dev/check logs (never real-test.txt!).
const jsonl = toJsonlRows(synSnippets, 0, 1.0, 'syn');
let nextSid = synSnippets.length;
const bndRows = toJsonlRows(bndSnippets, nextSid, 1.25, 'bnd');
jsonl.push(...bndRows);
nextSid += bndSnippets.length;

let realCount = 0;
for (const realFile of TRAINING_LOGS) {
  const url = new URL(`./data/${realFile}`, import.meta.url);
  if (!existsSync(url)) continue;
  const raw = readFileSync(url, 'utf8').replace(/^# from: .*\n/gm, '');
  const snips = parseSnippets(raw);
  const rows = toJsonlRows(snips, nextSid, 4.0, realFile);
  jsonl.push(...rows);
  nextSid += snips.length;
  realCount += rows.length;
}
writeFileSync(new URL('./out/context-train.jsonl', import.meta.url), jsonl.join('\n') + '\n');
console.log(
  `Training rows: ${jsonl.length} (${jsonl.length - bndRows.length - realCount} synthetic, ${bndRows.length} boundary, ${realCount} real dev/check)`,
);
