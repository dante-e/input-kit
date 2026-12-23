// Train and test a candidate without replacing the working weights or fixtures.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { TRAINING_LOGS } from './generate.ts';
import type { evaluatePipeline } from './pipeline-eval.ts';

const { values } = parseArgs({ options: { 'synthetic-only': { type: 'boolean' } } });
const root = fileURLToPath(new URL('../', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'input-kit-trial-'));
const tsx = ['--import', 'tsx'];
const evaluation = ['ml/evaluate.ts', 'dev.txt', 'challenge.txt', '--synthetic', '--stress', '--json'];
type Result = Pick<ReturnType<typeof evaluatePipeline>, 'model' | 'marked' | 'positives'> & { name: string };

function evaluate(): Result[] {
  const json = execFileSync(process.execPath, [...tsx, ...evaluation], { cwd, encoding: 'utf8' });
  return JSON.parse(json);
}

function copy(path: string) {
  cpSync(join(root, path), join(cwd, path), { recursive: true, dereference: true });
}

try {
  // Copy just the inputs. Keep old exports, unrelated files and test logs out of the trial.
  for (const path of ['src', 'tests/unit', 'tests/fixtures', 'package.json', 'tsconfig.json', 'vitest.config.ts']) {
    copy(path);
  }
  for (const file of readdirSync(join(root, 'ml'))) {
    if (file.endsWith('.ts') || file === 'train.py') copy(join('ml', file));
  }
  for (const file of ['dev.txt', 'challenge.txt']) copy(join('ml/data', file));
  if (!values['synthetic-only']) {
    for (const file of TRAINING_LOGS) {
      const path = join('ml/data', file);
      if (existsSync(join(root, path))) copy(path);
    }
  }
  mkdirSync(join(cwd, 'ml/viz'));
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'junction');

  const before = evaluate();
  execFileSync(process.execPath, [...tsx, 'ml/export.ts'], { cwd, stdio: 'inherit' });
  execFileSync('uv', ['run', 'ml/train.py'], { cwd, stdio: 'inherit' });
  const after = evaluate();
  console.log('\nCurrent weights → trial weights');
  for (const [i, result] of after.entries()) {
    const a = before[i]!.model;
    const b = result.model;
    console.log(
      `  ${result.name} — complete snippets ${a.complete} → ${b.complete} of ${result.positives}, ` +
      `fully masked ${a.masked} → ${b.masked} of ${result.marked}, ` +
      `unmarked masks ${a.extraMasks} → ${b.extraMasks}, overreach ${a.overreach} → ${b.overreach}`,
    );
  }
  const tests = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run'], { cwd, stdio: 'inherit' });
  if (tests.error) throw tests.error;
  process.exitCode = tests.status ?? 1;
} finally {
  rmSync(cwd, { recursive: true, force: true });
  console.log('Trial removed. Working weights and fixtures unchanged.');
}
