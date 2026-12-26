// Compare training ideas: npm run ml:quick -- "COVERED=1" "POSW=2 EMB=16"
// Each idea is a list of settings. The current settings always run too. Nothing in the project changes.
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ACTIVE, readInputs, SOLVED, type Summary } from './checks.ts';
import { TRAINING_LOGS } from './generate.ts';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'input-kit-quick-'));
const ideas = ['', ...process.argv.slice(2)];
/**
 * Each idea runs with the same seeds as the current settings, and each pair is compared. A seed changes
 * the network. The data, the trees and the first filter have no random part that matters, so they stay the same.
 */
const seeds = [0, 1, 2];
/** Compare at the same number of harmless parts hidden in the active files. */
const budgets = [80, 100, 120];
/** A smaller average difference counts as none. */
const smallest = 3;
const atOnce = 3;
const started = Date.now();
const inputs = readInputs([...TRAINING_LOGS, ...ACTIVE, ...SOLVED]);

const settings = (idea: string) => Object.fromEntries(idea.split(/\s+/).filter(Boolean).map((part) => {
  if (!/^[A-Z]\w*=[\d.]+$/.test(part)) throw new Error(`Write settings as NAME=number, not "${part}"`);
  return part.split('=');
}));

async function inBatches<T>(jobs: Array<() => Promise<T>>): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]!();
    }
  }));
  return results;
}

async function command(cwd: string, env: Record<string, string>, file: string, args: string[]) {
  const threads = { OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '1', VECLIB_MAXIMUM_THREADS: '1' };
  return (await run(file, args, { cwd, env: { ...process.env, ...threads, ...env }, maxBuffer: 1 << 28 })).stdout;
}

type Point = Summary & { hide: number };
interface Result { curve: Point[]; solved: Summary; newProducts: Summary }

/** Values hidden when `budget` harmless parts are hidden, read from the line between two cutoffs. */
function hiddenAt(curve: Point[], budget: number, value = (p: Point) => p.hidden): number {
  const points = [...curve].sort((a, b) => a.harmlessHidden - b.harmlessHidden || value(a) - value(b));
  const above = points.findIndex((p) => p.harmlessHidden > budget);
  if (above === 0) return value(points[0]!);
  const low = points.at(above === -1 ? -1 : above - 1)!;
  if (above === -1) return value(low);
  const high = points[above]!;
  return value(low) + (value(high) - value(low)) * (budget - low.harmlessHidden) / (high.harmlessHidden - low.harmlessHidden);
}

const mean = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0) / numbers.length;
const score = ({ curve }: Result) => mean(budgets.map((b) => hiddenAt(curve, b)));
const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;

function verdict(differences: number[]): string {
  const average = mean(differences);
  if (Math.abs(average) < smallest) return 'no difference';
  if (average > 0) return Math.min(...differences) > -smallest ? 'BETTER' : 'unclear: one pair is worse';
  return Math.max(...differences) < smallest ? 'worse' : 'unclear';
}

try {
  ideas.forEach(settings);
  const makeCopy = (name: string) => {
    const dir = join(work, name);
    for (const path of ['src', 'tests/fixtures', 'tests/unit', 'vitest.config.ts', 'package.json', 'tsconfig.json']) cpSync(join(root, path), join(dir, path), { recursive: true });
    for (const file of readdirSync(join(root, 'ml'))) if (/\.(ts|py)$/.test(file)) cpSync(join(root, 'ml', file), join(dir, 'ml', file));
    for (const path of ['ml/data']) cpSync(join(root, path), join(dir, path), { recursive: true });
    mkdirSync(join(dir, 'ml/viz'));
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
    return dir;
  };

  // A run with the same code, data and settings gives the same result, so keep it.
  const code = createHash('sha256');
  const add = (path: string) => {
    for (const entry of readdirSync(join(root, path), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.isDirectory()) add(join(path, entry.name));
      else code.update(join(path, entry.name)).update(readFileSync(join(root, path, entry.name)));
    }
  };
  for (const path of ['src/core', 'ml/data']) add(path);
  for (const file of readdirSync(join(root, 'ml')).sort()) if (/\.(ts|py)$/.test(file) && file !== 'quick.ts') code.update(readFileSync(join(root, 'ml', file)));
  const version = code.digest('hex');
  const cache = join(root, 'ml/out/quick');
  mkdirSync(cache, { recursive: true });
  const cachePath = (idea: string) =>
    join(cache, `${createHash('sha256').update(JSON.stringify([version, Object.entries(settings(idea)).sort(), seeds])).digest('hex').slice(0, 20)}.json`);

  // One process per idea reads the data once and trains a network for each seed.
  const copies = ideas.map((idea, i) => existsSync(cachePath(idea)) ? '' : makeCopy(`${i}-0`));
  const trained = await inBatches(ideas.map((idea, i) => async () => {
    const dir = copies[i]!;
    if (!dir) return null;
    const weights = join(dir, 'src/core/detection/ml/nn-weights.ts');
    const before = statSync(weights).mtimeMs;
    await command(dir, settings(idea), process.execPath, ['--import', 'tsx', 'ml/export.ts']);
    await command(dir, { ...settings(idea), QUICK: '1', SEEDS: seeds.join() }, 'uv', ['run', 'ml/train.py']);
    if (statSync(weights).mtimeMs === before) throw new Error('Training did not write the weights');
    return dir;
  }));

  const jobs = ideas.flatMap((idea, i) => seeds.map((seed, j) => async (): Promise<Result> => {
    const first = trained[i];
    if (!first) return JSON.parse(readFileSync(cachePath(idea), 'utf8'))[j];
    const dir = j === 0 ? first : join(work, `${i}-${seed}`);
    // From the first copy, not from the project, so that edits during a run change nothing
    if (j > 0) cpSync(first, dir, { recursive: true, verbatimSymlinks: true, filter: (path) => !path.startsWith(join(first, 'ml/out')) });
    if (j > 0) {
      const made = join(first, `ml/out/seed-${seed}`);
      cpSync(join(first, 'src/core/detection/ml/weights.ts'), join(dir, 'src/core/detection/ml/weights.ts'));
      cpSync(join(made, 'nn-weights.ts'), join(dir, 'src/core/detection/ml/nn-weights.ts'));
      cpSync(join(made, 'ml-parity.json'), join(dir, 'tests/fixtures/ml-parity.json'));
    }
    // The app must get the same scores as the trainer.
    await command(dir, {}, process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/unit/ml-detector.test.ts', '-t', 'quantized Python']);
    const result: Result = JSON.parse(await command(dir, {}, process.execPath, ['--import', 'tsx', 'ml/checks.ts', '--curve']));
    return result;
  }));

  const flat = await inBatches(jobs);
  const results = ideas.map((idea, i) => ({ idea: idea || 'current settings', runs: seeds.map((_, j) => flat[i * seeds.length + j]!) }));
  ideas.forEach((idea, i) => writeFileSync(cachePath(idea), JSON.stringify(results[i]!.runs)));
  const [current] = results;
  const { marked, hiddenByRules } = current!.runs[0]!.curve[0]!;
  console.log(`Active files: the rules hide ${hiddenByRules} of ${marked}. Each number is what the model hides on top, with ${budgets.join(', ')} harmless parts hidden.\n`);
  for (const { idea, runs } of results) {
    const differences = runs.map((r, j) => score(r) - score(current!.runs[j]!));
    const at = (value: (p: Point) => number) => mean(runs.map((r) => hiddenAt(r.curve, 100, value))).toFixed(0);
    console.log(idea);
    console.log(`  hidden        ${budgets.map((b) => mean(runs.map((r) => hiddenAt(r.curve, b))) - hiddenByRules).map((n) => n.toFixed(1)).join(', ')}`);
    if (idea !== 'current settings') {
      console.log(`  each pair     ${differences.map(signed).join(', ')}   average ${signed(mean(differences))}   ${verdict(differences)}`);
    }
    console.log(`  not hidden at 100: usernames ${at((p) => p.kinds.username!.silent)}, passwords and keys ${at((p) => p.kinds['password or key']!.silent)}, stopped by the first filter ${at((p) => p.stages.gate!)}`);
    const solved = runs.map((r) => r.solved);
    console.log(`  solved files  ${mean(solved.map((s) => s.hidden)).toFixed(1)} of ${solved[0]!.marked} hidden, ${mean(solved.map((s) => s.harmlessHidden)).toFixed(1)} harmless hidden`);
    const unseen = runs.map((r) => r.newProducts);
    console.log(`  new products  ${mean(unseen.map((s) => s.hidden)).toFixed(0)} of ${unseen[0]!.marked} hidden, ${mean(unseen.map((s) => s.harmlessHidden)).toFixed(0)} harmless hidden, at the current cutoff`);
  }

  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const folder = join(root, 'ml/out/results');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({
    commit: git('rev-parse', '--short', 'HEAD'), changed: git('status', '--porcelain').split('\n').filter(Boolean),
    inputs: Object.fromEntries(inputs.map(({ name, hash }) => [name, hash])), seeds, budgets, results,
  }) + '\n');
  console.log(`\n${Math.round((Date.now() - started) / 1000)} seconds. Saved in ${file.slice(root.length)}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
