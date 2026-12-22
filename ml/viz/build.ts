// Bundles the visualization, the current model and its training examples into one HTML file.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { FEATURE_NAMES } from '../../src/core/detection/ml/features.ts';
import { unpackTrees } from '../../src/core/detection/ml/infer.ts';
import { walk } from './walk.ts';
import { MODEL } from '../../src/core/detection/ml/weights.ts';

const TREES = unpackTrees(MODEL);

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));

// The rows train.py learned from: every fifth snippet was held back.
const width = FEATURE_NAMES.length;
const rows = readFileSync(path('../out/train.csv'), 'utf8').trim().split('\n').slice(1)
  .map((line) => line.split(',').map(Number))
  .filter((row) => row[width + 1]! % 5 !== 0);
const label = (row: number[]) => row[width]!;

/** What was in each pile when its push was decided. */
export interface Pile { count: number; sensitive: number; guess: number }

const scores = rows.map(() => MODEL.base);
const piles = TREES.map((tree) => {
  const sums = new Map<number, Pile & { spread: number }>();
  const leaves = rows.map((row) => walk(tree, row).at(-1)!);
  rows.forEach((row, i) => {
    const guess = 1 / (1 + Math.exp(-scores[i]!));
    const pile = sums.get(leaves[i]!) ?? { count: 0, sensitive: 0, guess: 0, spread: 0 };
    pile.count++;
    pile.sensitive += label(row);
    pile.guess += guess;
    pile.spread += guess * (1 - guess);
    sums.set(leaves[i]!, pile);
  });
  leaves.forEach((leaf, i) => (scores[i]! += tree.value[leaf]!));
  return Object.fromEntries([...sums].map(([leaf, p]) => {
    return [leaf, { count: p.count, sensitive: p.sensitive / p.count, guess: p.guess / p.count }];
  }));
});

// An even sample of real training rows for the falling dots.
const sample = Array.from({ length: 200 }, (_, i) => rows[Math.floor((i * rows.length) / 200)]!)
  .map((row) => ({ path: walk(TREES[0]!, row), sensitive: label(row) === 1 }));

const data = { piles, sample, total: rows.length, curve: JSON.parse(readFileSync(path('curve.json'), 'utf8')) };
const script = buildSync({
  entryPoints: [path('main.ts')], bundle: true, minify: true, write: false, target: 'es2022',
  define: { DATA: JSON.stringify(data) },
}).outputFiles[0]!.text;
mkdirSync(path('../out'), { recursive: true });
writeFileSync(path('../out/viz.html'), readFileSync(path('index.html'), 'utf8').replace('/*SCRIPT*/', () => script));
console.log(`Open ${path('../out/viz.html')}`);
