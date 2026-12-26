import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAYOUTS } from '../../ml/layouts.ts';

const read = (path: string) => readFileSync(new URL(`../../ml/${path}`, import.meta.url), 'utf8');
const lock = JSON.parse(read('data/locked-test.json')) as { sha256: string; products: string[]; trainingProducts: string[] };
const productsIn = (text: string) =>
  [...text.matchAll(/^### (.+?)(?:-\d+)?\.\w+$/gm)].map((m) => m[1]!.toLowerCase());

describe('locked test set', () => {
  it('has not changed', () => {
    expect(createHash('sha256').update(read('data/locked-test.txt')).digest('hex')).toBe(lock.sha256);
  });

  it('shares no product with the training files', () => {
    const locked = new Set(lock.products);
    expect(lock.trainingProducts.filter((p) => locked.has(p))).toEqual([]);
    const training = readdirSync(new URL('../../ml/data/', import.meta.url)).filter((f) => /train.*\.txt$/.test(f));
    expect(training.length).toBeGreaterThan(0);
    for (const file of training) {
      expect(productsIn(read(`data/${file}`)).filter((p) => locked.has(p)), file).toEqual([]);
    }
  });

  it('shares no product and no run of four words with the line layouts', () => {
    const products = new Set(lock.products);
    expect(Object.keys(LAYOUTS).filter((name) => products.has(name))).toEqual([]);
    const runs = (text: string) => {
      const words = text.replace(/[«»⟦⟧]/g, '').toLowerCase().match(/[a-z]{2,}/g) ?? [];
      return words.slice(3).map((_, i) => words.slice(i, i + 4).join(' '));
    };
    const locked = new Set(read('data/locked-test.txt').split('\n').flatMap(runs));
    for (const [name, lines] of Object.entries(LAYOUTS)) {
      const parts = lines.flatMap((line) => line.split(/\{\w+\}/));
      expect(parts.flatMap(runs).filter((run) => locked.has(run)), name).toEqual([]);
    }
  });

  it('is not used by training, checks or experiments', () => {
    for (const file of ['export.ts', 'checks.ts', 'quick.ts', 'trial.ts', 'train.py', 'log-templates.ts', 'layouts.ts', 'generate.ts']) {
      expect(read(file), file).not.toContain('locked-test');
    }
  });
});
