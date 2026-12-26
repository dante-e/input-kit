// The files that every version is compared on, and one summary of the results.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mlCutoffs } from '../src/core/detection/ml/index.ts';
import { KINDS } from './kinds.ts';
import { CHECK_LAYOUTS } from './layouts.ts';
import { templateCorpus } from './log-templates.ts';
import { evaluatePipeline } from './pipeline-eval.ts';
import { parseSnippets } from './snippets.ts';

/** Files that the current rules and model already solve. They only guard against regressions. */
export const SOLVED = ['dev.txt', 'challenge.txt', 'complex.txt'];
export const ACTIVE = [
  'logs-dev.txt', 'gaps-dev.txt', 'final-test.txt', 'public-test.txt', 'commerce-test.txt', 'real-final.txt', 'real-test.txt',
];
/** Not in Git, because of their licenses */
const PRIVATE_RE = /^real-/;

const dataUrl = (name: string) => new URL(`./data/${name}`, import.meta.url);

/** A missing file must not look like a better score. Only private files can be absent, and never silently. */
export function readInputs(names: string[]) {
  return names.flatMap((name) => {
    if (!existsSync(dataUrl(name))) {
      if (!PRIVATE_RE.test(name)) throw new Error(`Missing data file: ml/data/${name}`);
      console.error(`Not used, because it is private and not on this computer: ${name}`);
      return [];
    }
    const text = readFileSync(dataUrl(name), 'utf8');
    return [{ name, text, hash: createHash('sha256').update(text).digest('hex').slice(0, 12) }];
  });
}

export interface Summary {
  marked: number;
  hidden: number;
  suggested: number;
  silent: number;
  partial: number;
  harmlessHidden: number;
  harmlessSuggested: number;
  suggestionRows: number;
  suggestionSnippets: number;
  suggestionWorst: number;
  tooWide: number;
  snippetsProtected: number;
  hiddenByRules: number;
  stages: Record<string, number>;
  kinds: Record<string, Record<'hidden' | 'suggested' | 'silent' | 'partial', number>>;
}

type Report = ReturnType<typeof evaluatePipeline>;

export function summarize(reports: Report[]): Summary {
  const sum = (value: (r: Report) => number) => reports.reduce((n, r) => n + value(r), 0);
  const values = reports.flatMap((r) => r.values);
  const count = (kind: string, state: string) => values.filter((v) => v.kind === kind && v.model === state).length;
  return {
    marked: sum((r) => r.marked),
    hidden: sum((r) => r.model.masked),
    suggested: sum((r) => r.model.review),
    silent: sum((r) => r.model.missed),
    partial: sum((r) => r.model.partial),
    harmlessHidden: sum((r) => r.model.extraMasks),
    harmlessSuggested: sum((r) => r.model.extraReviews),
    suggestionRows: sum((r) => r.model.reviewRows),
    suggestionSnippets: sum((r) => r.model.reviewSnippets),
    suggestionWorst: Math.max(0, ...reports.map((r) => r.model.reviewWorst)),
    tooWide: sum((r) => r.model.overreach),
    snippetsProtected: sum((r) => r.model.complete),
    hiddenByRules: sum((r) => r.rules.masked),
    stages: Object.fromEntries((['noCandidate', 'gate', 'score', 'other'] as const).map((s) => [s, sum((r) => r.misses[s])])),
    kinds: Object.fromEntries(KINDS.map((kind) => [kind, {
      hidden: count(kind, 'masked'), suggested: count(kind, 'review'), silent: count(kind, 'missed'), partial: count(kind, 'partial'),
    }])),
  };
}

/** Score the files at each pair of cutoffs, without changing any file. */
export function scoreAt(names: string[], cutoffs: Array<{ hide: number; suggest: number }>) {
  const inputs = readInputs(names).map(({ name, text }) => ({ name, snippets: parseSnippets(text.replace(/^# from: .*\n/gm, '')) }));
  const saved = { ...mlCutoffs };
  try {
    return cutoffs.map((cutoff) => {
      Object.assign(mlCutoffs, cutoff);
      const reports = inputs.map(({ name, snippets }) => ({ name, report: evaluatePipeline(snippets) }));
      return { ...cutoff, reports, summary: summarize(reports.map((r) => r.report)) };
    });
  } finally {
    Object.assign(mlCutoffs, saved);
  }
}

/** Invented values in the lines of products that training never uses */
export const scoreNewProducts = () => summarize([evaluatePipeline(templateCorpus(400, 79, CHECK_LAYOUTS, 'check'))]);

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!);
if (isMain && process.argv.includes('--curve')) {
  // For ml/quick.ts: the active files at many hide cutoffs, and the solved files at the app's cutoffs.
  const hides = [0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98];
  const curve = scoreAt(ACTIVE, hides.map((hide) => ({ hide, suggest: hide }))).map(({ hide, summary }) => ({ hide, ...summary }));
  const solved = scoreAt(SOLVED, [{ ...mlCutoffs }])[0]!.summary;
  console.log(JSON.stringify({ curve, solved, newProducts: scoreNewProducts() }));
} else if (isMain) {
  // `--save NAME` keeps what happened to each value, and `--against NAME` lists the values that were hidden then and are not now.
  const option = (flag: string) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : undefined);
  const saved = (name: string) => new URL(`./out/checks-${name}.json`, import.meta.url);
  const at = [{ ...mlCutoffs }];
  console.log(`Hide at ${mlCutoffs.hide}, suggest at ${mlCutoffs.suggest}`);
  for (const [title, names] of [['Active files', ACTIVE], ['Solved files', SOLVED], ['All files', [...ACTIVE, ...SOLVED]]] as const) {
    const { summary: s, reports } = scoreAt([...names], at)[0]!;
    console.log(`\n${title}: ${s.marked} values, ${s.hiddenByRules} hidden by the rules alone`);
    console.log(`  hidden ${s.hidden}, suggested ${s.suggested}, partly hidden ${s.partial}, silent ${s.silent}; snippets fully protected ${s.snippetsProtected}`);
    console.log(`  harmless hidden ${s.harmlessHidden}, too wide ${s.tooWide}, harmless suggested ${s.harmlessSuggested} (${s.suggestionRows} rows in ${s.suggestionSnippets} snippets, worst ${s.suggestionWorst})`);
    if (title === 'All files') continue;
    console.log(`  silent by stage: ${Object.entries(s.stages).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    for (const { name, report: r } of reports) {
      console.log(`    ${name.padEnd(18)} hidden ${r.model.masked}/${r.marked}, silent ${r.model.missed}, harmless hidden ${r.model.extraMasks}`);
    }
    if (title !== 'Active files') continue;
    console.log('  by kind:');
    for (const [kind, k] of Object.entries(s.kinds)) {
      console.log(`    ${kind.padEnd(18)} hidden ${String(k.hidden).padStart(4)}, suggested ${String(k.suggested).padStart(2)}, partly ${k.partial}, silent ${k.silent}`);
    }
  }
  const fresh = scoreNewProducts();
  console.log(`\nLines of products that training never uses: hidden ${fresh.hidden} of ${fresh.marked}, suggested ${fresh.suggested}, silent ${fresh.silent}, harmless hidden ${fresh.harmlessHidden}, harmless suggested ${fresh.harmlessSuggested}`);
  const now = scoreAt([...ACTIVE, ...SOLVED], at)[0]!.reports.flatMap(({ name, report }) => report.values.map((v) => ({ ...v, id: `${name} ${v.at}` })));
  const [save, against] = [option('--save'), option('--against')];
  if (save) {
    mkdirSync(new URL('./out/', import.meta.url), { recursive: true });
    writeFileSync(saved(save), JSON.stringify(now));
  }
  if (against) {
    const before = new Map((JSON.parse(readFileSync(saved(against), 'utf8')) as typeof now).map((v) => [v.id, v]));
    const exposed = now.filter((v) => v.model !== 'masked' && before.get(v.id)?.model === 'masked');
    const covered = now.filter((v) => v.model === 'masked' && before.has(v.id) && before.get(v.id)!.model !== 'masked');
    console.log(`\nAgainst ${against}: ${covered.length} newly hidden, ${exposed.length} no longer hidden, ${exposed.filter((v) => v.kind === 'password or key').length} of them passwords or keys`);
    for (const v of exposed) console.log(`    ${v.id} (${v.kind}): ${v.model}`);
  }
}
