// Step 1: make training snippets, run the app's own feature + context code on them, write CSV + JSONL.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { FEATURE_NAMES, extractFeatures } from '../src/core/detection/ml/features.ts';
import { boundaryCorpus, syntheticCorpus, TRAINING_LOGS } from './generate.ts';
import { templateCorpus } from './log-templates.ts';
import { TRAINING_LAYOUTS } from './layouts.ts';
import { labelSnippet, parseSnippets, type Snippet } from './snippets.ts';

function toCsv(snippets: Snippet[]): string {
  const rows = [[...FEATURE_NAMES, 'label', 'snippet'].join(',')];
  snippets.map((s) => labelSnippet(s, 'early')).forEach((snippet, i) => {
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
  mark: Parameters<typeof labelSnippet>[1] = 'early',
  products: string[] = [],
): string[] {
  const lines: string[] = [];
  snippets.map((s) => labelSnippet(s, mark)).forEach((snippet, idx) => {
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
          p: products[idx],
        }),
      );
    }
  });
  return lines;
}

/** Real logs count for more. The large open-source set needs less help per line than the small local ones. */
const LOG_WEIGHT: Record<string, number> = { 'logs-train.txt': Number(process.env.W_LOGS ?? 2) };
const TEMPLATE_WEIGHT = Number(process.env.W_TPL ?? 1.25);
const LAYOUT_WEIGHT = Number(process.env.W_LAYOUT ?? 1.25);

/** MADE_UP is the share of the older made-up examples to use, spread evenly. */
const madeUp = Number(process.env.MADE_UP ?? 1);
const share = <T>(items: T[]) => items.filter((_, i) => Math.floor((i + 1) * madeUp) > Math.floor(i * madeUp));

const synSnippets = share(syntheticCorpus());
const bndSnippets = share(boundaryCorpus());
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
for (const row of bndRows) jsonl.push(row);
nextSid += bndSnippets.length;

const tplSnippets = share(templateCorpus());
const tplRows = toJsonlRows(tplSnippets, nextSid, TEMPLATE_WEIGHT, 'tpl');
for (const row of tplRows) jsonl.push(row);
nextSid += tplSnippets.length;

const LAYOUT_PRODUCTS = Object.fromEntries(Object.entries(TRAINING_LAYOUTS).slice(0, Number(process.env.PRODUCTS ?? 999)));
// LAYOUTS sets the number of snippets from the layouts of real products.
const layoutSnippets = templateCorpus(Number(process.env.LAYOUTS ?? 12000), 78, LAYOUT_PRODUCTS, 'layout');
const layoutProducts = layoutSnippets.map((s) => `layout ${s.name.split('-')[1]}`);
const layoutRows = toJsonlRows(layoutSnippets, nextSid, LAYOUT_WEIGHT, 'layout', 'early', layoutProducts);
for (const row of layoutRows) jsonl.push(row);
nextSid += layoutSnippets.length;

let realCount = 0;
for (const realFile of TRAINING_LOGS) {
  const url = new URL(`./data/${realFile}`, import.meta.url);
  if (!existsSync(url)) {
    if (!realFile.startsWith('real-')) throw new Error(`Missing data file: ml/data/${realFile}`);
    console.warn(`Not used, because it is private and not on this computer: ${realFile}`);
    continue;
  }
  const marked = parseSnippets(readFileSync(url, 'utf8'));
  // Logs of one product stay on one side of every split: the source, and the first word of the file name.
  const products = marked.map((s) => `${/^# from: (\S+)/m.exec(s.text)?.[1] ?? realFile} ${/^[a-z]+/i.exec(s.name)?.[0] ?? s.name}`);
  const snips = marked.map((s) => ({ ...s, text: s.text.replace(/^# from: .*\n/gm, '') }));
  const rows = toJsonlRows(snips, nextSid, LOG_WEIGHT[realFile] ?? 4, realFile, process.env.COVERED === '1' ? 'all' : 'early', products);
  for (const row of rows) jsonl.push(row);
  nextSid += snips.length;
  realCount += rows.length;
}
writeFileSync(new URL('./out/context-train.jsonl', import.meta.url), jsonl.join('\n') + '\n');
console.log(
  `Training rows: ${jsonl.length} (${jsonl.length - bndRows.length - tplRows.length - layoutRows.length - realCount} synthetic, ${bndRows.length} boundary, ${tplRows.length} template, ${layoutRows.length} product layout, ${realCount} real dev/check)`,
);
