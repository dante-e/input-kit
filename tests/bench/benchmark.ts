import { readFileSync } from 'node:fs';
import { createSource } from '../../src/core/input.ts';
import { createEmptyReplacementMap, createEmptyReviewRules } from '../../src/core/review.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import type { SourceItem } from '../../src/core/types.ts';

const textEncoder = new TextEncoder();

interface NodeProcessLike {
  memoryUsage?: () => { heapUsed: number };
}

function getHeapUsed(): number {
  const proc = (globalThis as { process?: NodeProcessLike }).process;
  return proc?.memoryUsage ? proc.memoryUsage().heapUsed : 0;
}

interface BenchmarkCase {
  name: string;
  buildSources: () => SourceItem[];
  collapseRepeats?: boolean;
  compactJson?: boolean;
}

function generateLogPayload(targetBytes: number): string {
  const chunks: string[] = [];
  let bytes = 0;
  let i = 0;
  while (bytes < targetBytes) {
    const orderNum = 1000 + (i % 250);
    const userIdx = i % 100;
    const line =
      i % 7 === 0
        ? `2026-12-19T21:55:${String(i % 60).padStart(2, '0')}Z ERROR order=ORD-${orderNum} email=user${userIdx}@example.com ip=10.24.${i % 255}.${(i * 7) % 255} payment timeout status=504\n`
        : `2026-12-19T21:55:${String(i % 60).padStart(2, '0')}Z INFO retry order=ORD-${orderNum} email=user${userIdx}@example.com duration=142ms\n`;
    chunks.push(line);
    bytes += textEncoder.encode(line).byteLength;
    i++;
  }
  return chunks.join('');
}

/** Real layouts from many products. The rules explain little of this text, so the model reads much of it. */
function mixedLogs(targetBytes: number): string {
  const text = ['logs-dev.txt', 'logs-train.txt']
    .map((name) => readFileSync(new URL(`../../ml/data/${name}`, import.meta.url), 'utf8'))
    .join('\n')
    .replace(/^#.*\n|[«»⟦⟧]/gm, '');
  return text.repeat(Math.ceil(targetBytes / textEncoder.encode(text).byteLength)).slice(0, targetBytes);
}

function generateLongSingleLine(targetBytes: number): string {
  const token = 'INFO order=ORD-8841 email=maya@example.com status=200 ';
  const repeats = Math.ceil(targetBytes / token.length);
  return token.repeat(repeats).slice(0, targetBytes);
}

function generateManySmallFiles(count: number): SourceItem[] {
  const sources: SourceItem[] = [];
  for (let i = 0; i < count; i++) {
    const content = JSON.stringify(
      {
        orderId: `ORD-${8000 + (i % 50)}`,
        email: `customer${i % 40}@example.com`,
        status: 200,
        payment: { result: i % 5 === 0 ? 'timeout' : 'ok', amount: 19.99 },
      },
      null,
      2,
    );
    sources.push(
      createSource({
        name: `service-${i}.json`,
        content,
        origin: 'file',
        existingCount: i,
      }),
    );
  }
  return sources;
}

const CASES: BenchmarkCase[] = [
  {
    name: '100 KiB log',
    buildSources: () => [
      createSource({ name: '100k.log', content: generateLogPayload(100 * 1024), origin: 'paste' }),
    ],
    collapseRepeats: true,
  },
  {
    name: '1 MiB log',
    buildSources: () => [
      createSource({ name: '1m.log', content: generateLogPayload(1024 * 1024), origin: 'paste' }),
    ],
    collapseRepeats: true,
  },
  {
    name: '10 MiB log',
    buildSources: () => [
      createSource({ name: '10m.log', content: generateLogPayload(10 * 1024 * 1024), origin: 'paste' }),
    ],
    collapseRepeats: false,
  },
  {
    name: '50 MiB log',
    buildSources: () => [
      createSource({ name: '50m.log', content: generateLogPayload(50 * 1024 * 1024), origin: 'paste' }),
    ],
    collapseRepeats: false,
  },
  {
    name: '1 MiB of mixed logs',
    buildSources: () => [
      createSource({ name: 'mixed.log', content: mixedLogs(1024 * 1024), origin: 'paste' }),
    ],
  },
  {
    name: '1 MiB single line',
    buildSources: () => [
      createSource({ name: 'single-line.log', content: generateLongSingleLine(1024 * 1024), origin: 'paste' }),
    ],
  },
  {
    name: '200 small JSON files',
    buildSources: () => generateManySmallFiles(200),
    compactJson: true,
  },
];

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

async function main(): Promise<void> {
  console.log('Input Kit — Repeatable Pipeline Benchmark\n');
  console.log('| Sample | Input Size | Output Size | Elapsed (ms) | Replacements | Heap Delta |');
  console.log('|---|---:|---:|---:|---:|---:|');

  for (const bench of CASES) {
    const sources = bench.buildSources();
    const rules = createEmptyReviewRules();
    const cleanup = {
      ...createDefaultCleanupOptions(),
      collapseRepeats: Boolean(bench.collapseRepeats),
      compactJson: Boolean(bench.compactJson),
    };

    const memBefore = getHeapUsed();
    const t0 = performance.now();
    const result = runPipeline({
      revision: 1,
      sources,
      rules,
      cleanup,
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });
    const elapsed = performance.now() - t0;
    const memAfter = getHeapUsed();
    const heapDelta = Math.max(0, memAfter - memBefore);

    console.log(
      `| ${bench.name} | ${formatMiB(result.summary.inputBytes)} | ${formatMiB(result.summary.outputBytes)} | ${elapsed.toFixed(1)} ms | ${result.summary.totalReplacements} | ${formatMiB(heapDelta)} |`,
    );
  }
}

void main();
