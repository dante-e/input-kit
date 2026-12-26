import { detectAllFindings } from './detection.ts';
import { assembleOutput, recheckFinalOutput, toSafeSnippet } from './output.ts';
import { assignReplacementLabels, resolveOverlaps } from './review.ts';
import { transformSource } from './transformation.ts';
import type {
  FindingCategory,
  PipelineRequest,
  PipelineResult,
  PipelineSummary,
  ResolvedFinding,
} from './types.ts';

export { createDefaultCleanupOptions } from './cleanup.ts';

export type PipelinePhase = 'detecting' | 'transforming' | 'verifying';

export type PipelineProgressCallback = (phase: PipelinePhase, percent: number) => void;

const ALL_CATEGORIES: readonly FindingCategory[] = [
  'credential',
  'possible_credential',
  'private_key',
  'api_key',
  'email',
  'json_secret',
  'ip_address',
  'user_dir',
  'hostname',
  'phone',
  'identifier',
  'custom_literal',
  'custom_field',
];

/**
 * Computes exact UTF-8 byte length of a JS UTF-16 string in O(n) with zero heap allocation.
 */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < len) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function countLines(text: string): number {
  const len = text.length;
  if (len === 0) return 0;
  let lines = 1;
  for (let i = 0; i < len; i++) {
    if (text.charCodeAt(i) === 0x0a) {
      lines++;
    }
  }
  if (len > 1 && text.charCodeAt(len - 1) === 0x0a) {
    lines--;
  }
  return lines;
}

function createEmptyCategoryCounts(): PipelineSummary['byCategory'] {
  const counts = {} as PipelineSummary['byCategory'];
  for (let i = 0; i < ALL_CATEGORIES.length; i++) {
    const cat = ALL_CATEGORIES[i]!;
    counts[cat] = { total: 0, masked: 0, suggested: 0, kept: 0 };
  }
  return counts;
}

export function runPipelineWithProgress(
  request: PipelineRequest,
  onProgress?: PipelineProgressCallback,
): PipelineResult {
  const startMs = performance.now();

  const activeSources = request.sources.filter((s) => !s.excluded);

  onProgress?.('detecting', 15);
  const rawFindings = detectAllFindings(activeSources, request.rules, {
    experimentalMl: request.experimentalMl,
  });
  const nonOverlapping = resolveOverlaps(rawFindings, request.rules);
  const { resolved: resolvedFindings, nextMap } = assignReplacementLabels({
    findings: nonOverlapping,
    sources: activeSources,
    rules: request.rules,
    existingMap: request.replacementMap,
  });

  // Group resolved findings by sourceId for O(n) transformation dispatch
  const findingsBySource = new Map<string, ResolvedFinding[]>();
  for (let i = 0; i < resolvedFindings.length; i++) {
    const f = resolvedFindings[i]!;
    let list = findingsBySource.get(f.sourceId);
    if (!list) {
      list = [];
      findingsBySource.set(f.sourceId, list);
    }
    list.push(f);
  }

  onProgress?.('transforming', 55);
  const sourceResults = activeSources.map((source) =>
    transformSource({
      source,
      findings: findingsBySource.get(source.id) ?? [],
      cleanup: request.cleanup,
    }),
  );

  onProgress?.('verifying', 85);
  const { outputText, outputHighlights } = assembleOutput({
    sourceResults,
    outputFormat: request.outputFormat,
  });

  const recheckFindings = recheckFinalOutput({
    outputText,
    outputHighlights,
    rules: request.rules,
    replacementMap: nextMap,
    resolvedFindings,
  });

  const unreviewed = new Set<string>();
  const byCategory = createEmptyCategoryCounts();
  for (let i = 0; i < resolvedFindings.length; i++) {
    const f = resolvedFindings[i]!;
    const bucket = byCategory[f.category];
    bucket.total++;
    if (f.action === 'mask') {
      bucket.masked++;
    } else if (f.userOverride) {
      bucket.kept++;
    } else if (f.severity === 'suggest') {
      bucket.suggested++;
      unreviewed.add(toSafeSnippet(f.matchValue));
    } else {
      bucket.kept++;
    }
  }

  let totalReplacements = 0;
  let totalRepeatedLinesCollapsed = 0;
  let totalJsonTypeChanges = 0;
  for (let i = 0; i < sourceResults.length; i++) {
    const sr = sourceResults[i]!;
    totalReplacements += sr.replacementCount;
    totalRepeatedLinesCollapsed += sr.repeatedLinesCollapsed;
    totalJsonTypeChanges += sr.jsonTypeChanges;
  }

  let unresolvedCount = 0;
  let keptCount = 0;
  for (let i = 0; i < recheckFindings.length; i++) {
    if (recheckFindings[i]!.keptByUser) {
      keptCount++;
    } else {
      unresolvedCount++;
      unreviewed.add(recheckFindings[i]!.snippet);
    }
  }

  let inputBytes = 0;
  let inputLines = 0;
  for (let i = 0; i < activeSources.length; i++) {
    const content = activeSources[i]!.content;
    inputBytes += utf8ByteLength(content);
    inputLines += countLines(content);
  }

  const outputBytes = utf8ByteLength(outputText);
  const outputLines = countLines(outputText);

  const summary: PipelineSummary = {
    totalReplacements,
    totalRepeatedLinesCollapsed,
    totalJsonTypeChanges,
    unresolvedCount,
    unreviewedValues: unreviewed.size,
    keptCount,
    totalFindings: resolvedFindings.length,
    inputBytes,
    outputBytes,
    inputLines,
    outputLines,
    byCategory,
  };

  const processingMs = Math.max(0, performance.now() - startMs);

  return {
    revision: request.revision,
    outputText,
    outputHighlights,
    sourceResults,
    resolvedFindings,
    recheckFindings,
    replacementMap: nextMap,
    summary,
    processingMs,
  };
}

export function runPipeline(request: PipelineRequest): PipelineResult {
  return runPipelineWithProgress(request);
}
