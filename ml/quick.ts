// Compare training ideas quickly: npm run ml:quick -- "COVERED=1" "POSW=2 EMB=16"
// Each idea is a list of settings. The current settings always run too. Nothing in the project changes.
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'input-kit-quick-'));
const ideas = ['', ...process.argv.slice(2)];
/** Two runs that differ only by luck. A gain smaller than the gap between them means nothing. */
const seeds = [0, 1];
const cutoffs = [0.35, 0.7, 0.9];
const atOnce = 3;
const started = Date.now();
const checks = ['logs-dev', 'gaps-dev', 'dev', 'challenge', 'complex', 'final-test', 'public-test', 'commerce-test', 'real-final', 'real-test']
  .map((name) => `${name}.txt`)
  .filter((file) => existsSync(join(root, 'ml/data', file)));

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

function edit(path: string, pattern: RegExp, value: string) {
  const text = readFileSync(path, 'utf8');
  if (!pattern.test(text)) throw new Error(`${path} has no ${pattern}`);
  writeFileSync(path, text.replace(pattern, value));
}

interface Score { name: string; marked: number; rules: { masked: number }; model: { masked: number; extraMasks: number } }

try {
  ideas.forEach(settings);
  const makeCopy = (name: string) => {
    const dir = join(work, name);
    for (const path of ['src', 'tests/fixtures', 'tests/unit', 'vitest.config.ts', 'package.json', 'tsconfig.json']) cpSync(join(root, path), join(dir, path), { recursive: true });
    for (const file of readdirSync(join(root, 'ml'))) if (/\.(ts|py)$/.test(file)) cpSync(join(root, 'ml', file), join(dir, 'ml', file));
    for (const path of ['ml/data', 'ml/viz']) cpSync(join(root, path), join(dir, path), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
    return dir;
  };

  // Make each idea's training data once and share it between the seeds.
  const exported = await inBatches(ideas.map((idea, i) => async () => {
    const dir = makeCopy(`${i}-0`);
    await command(dir, settings(idea), process.execPath, ['--import', 'tsx', 'ml/export.ts']);
    return dir;
  }));

  const jobs = ideas.flatMap((idea, i) => seeds.map((seed) => async () => {
    const dir = seed === 0 ? exported[i]! : makeCopy(`${i}-${seed}`);
    if (seed !== 0) cpSync(join(exported[i]!, 'ml/out'), join(dir, 'ml/out'), { recursive: true });
    const weights = join(dir, 'src/core/detection/ml/nn-weights.ts');
    const before = readFileSync(weights, 'utf8');
    await command(dir, { ...settings(idea), QUICK: '1', SEED: String(seed) }, 'uv', ['run', 'ml/train.py']);
    if (readFileSync(weights, 'utf8') === before) throw new Error('Training did not change the weights');
    // The app must get the same scores as the trainer.
    await command(dir, {}, process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/unit/ml-detector.test.ts', '-t', 'quantized Python']);
    const rows: string[] = [];
    for (const cutoff of cutoffs) {
      const index = join(dir, 'src/core/detection/ml/index.ts');
      edit(index, /ML_THRESHOLD = [\d.]+/, `ML_THRESHOLD = ${cutoff}`);
      edit(index, /ML_REVIEW_THRESHOLD = [\d.]+/, 'ML_REVIEW_THRESHOLD = 0.2');
      const scores: Score[] = JSON.parse(await command(dir, {}, process.execPath, ['--import', 'tsx', 'ml/evaluate.ts', ...checks, '--json']));
      const sum = (value: (score: Score) => number) => scores.reduce((total, score) => total + value(score), 0);
      const byRules = sum((s) => s.rules.masked);
      rows.push([
        (idea || 'current settings').padEnd(28), seed, cutoff.toFixed(2),
        `${sum((s) => s.model.masked) - byRules} of ${sum((s) => s.marked) - byRules}`.padStart(11),
        String(sum((s) => s.model.extraMasks)).padStart(5),
        scores.map((s) => `${s.model.masked - s.rules.masked}/${s.marked - s.rules.masked}·${s.model.extraMasks}`).join('  '),
      ].join('  '));
    }
    return rows;
  }));

  const tables = await inBatches(jobs);
  console.log(`Values the rules missed that the model hides, and harmless parts it hides (·).\n${'idea'.padEnd(28)}  seed  cut  hidden  harmless  ${checks.map((c) => c.replace('.txt', '')).join('  ')}`);
  for (const rows of tables) console.log(rows.join('\n'));
  console.log(`${Math.round((Date.now() - started) / 1000)} seconds in total`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
