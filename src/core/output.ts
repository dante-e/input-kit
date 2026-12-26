import { detectTextFindings } from './detection.ts';
import { ML_REASON } from './detection/ml/index.ts';
import { makeDecisionKey, resolveOverlaps } from './review.ts';
import type {
  OutputFormat,
  OutputHighlight,
  RecheckFinding,
  ReplacementMapState,
  ResolvedFinding,
  ReviewRules,
  SourceFormat,
  SourceTransformResult,
} from './types.ts';

const MAX_SNIPPET_LENGTH = 48;

export function computeSafeMarkdownFence(content: string): string {
  let maxRun = 0;
  let currentRun = 0;
  const len = content.length;

  for (let i = 0; i < len; i++) {
    if (content.charCodeAt(i) === 0x60) {
      currentRun++;
      if (currentRun > maxRun) {
        maxRun = currentRun;
      }
    } else if (currentRun > 0) {
      currentRun = 0;
    }
  }

  return '`'.repeat(Math.max(3, maxRun + 1));
}

export function languageTagForFormat(format: SourceFormat): string {
  switch (format) {
    case 'json':
      return 'json';
    case 'markdown':
      return 'markdown';
    case 'code':
      return '';
    case 'log':
    case 'text':
      return 'text';
  }
}

export function assembleOutput(params: {
  sourceResults: SourceTransformResult[];
  outputFormat: OutputFormat;
}): {
  outputText: string;
  outputHighlights: OutputHighlight[];
} {
  const { sourceResults, outputFormat } = params;

  if (sourceResults.length === 0) {
    return { outputText: '', outputHighlights: [] };
  }

  if (sourceResults.length === 1) {
    const first = sourceResults[0]!;
    return {
      outputText: first.transformedContent,
      outputHighlights: first.contentHighlights,
    };
  }

  const chunks: string[] = [];
  const outputHighlights: OutputHighlight[] = [];
  let offset = 0;

  for (let i = 0; i < sourceResults.length; i++) {
    const sr = sourceResults[i]!;

    if (i > 0) {
      chunks.push('\n\n');
      offset += 2;
    }

    if (outputFormat === 'markdown') {
      const fence = computeSafeMarkdownFence(sr.transformedContent);
      const lang = languageTagForFormat(sr.format);
      const headingPrefix = '## ';
      const nameOffset = offset + headingPrefix.length;
      const header = `${headingPrefix}${sr.transformedName}\n${fence}${lang}\n`;
      const contentOffset = offset + header.length;

      chunks.push(header);
      if (sr.transformedContent.length > 0) {
        chunks.push(sr.transformedContent);
      }

      const needsNewlineBeforeFence =
        sr.transformedContent.length > 0 &&
        sr.transformedContent.charCodeAt(sr.transformedContent.length - 1) !== 0x0a;
      const footer = needsNewlineBeforeFence ? `\n${fence}` : fence;
      chunks.push(footer);

      for (let h = 0; h < sr.nameHighlights.length; h++) {
        const nh = sr.nameHighlights[h]!;
        outputHighlights.push({
          ...nh,
          start: nameOffset + nh.start,
          end: nameOffset + nh.end,
        });
      }

      for (let h = 0; h < sr.contentHighlights.length; h++) {
        const ch = sr.contentHighlights[h]!;
        outputHighlights.push({
          ...ch,
          start: contentOffset + ch.start,
          end: contentOffset + ch.end,
        });
      }

      offset += header.length + sr.transformedContent.length + footer.length;
    } else {
      const headingPrefix = '=== ';
      const nameOffset = offset + headingPrefix.length;
      const header = `${headingPrefix}${sr.transformedName} ===\n`;
      const contentOffset = offset + header.length;

      chunks.push(header);
      if (sr.transformedContent.length > 0) {
        chunks.push(sr.transformedContent);
      }

      for (let h = 0; h < sr.nameHighlights.length; h++) {
        const nh = sr.nameHighlights[h]!;
        outputHighlights.push({
          ...nh,
          start: nameOffset + nh.start,
          end: nameOffset + nh.end,
        });
      }

      for (let h = 0; h < sr.contentHighlights.length; h++) {
        const ch = sr.contentHighlights[h]!;
        outputHighlights.push({
          ...ch,
          start: contentOffset + ch.start,
          end: contentOffset + ch.end,
        });
      }

      offset += header.length + sr.transformedContent.length;
    }
  }

  return {
    outputText: chunks.join(''),
    outputHighlights,
  };
}

function isTokenChar(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x5f // _
  );
}

function isWithinGeneratedPlaceholder(
  outputText: string,
  start: number,
  end: number,
  generatedSet: Set<string>,
): boolean {
  let tokenStart = start;
  let tokenEnd = end;
  const len = outputText.length;

  while (tokenStart > 0 && isTokenChar(outputText.charCodeAt(tokenStart - 1))) {
    tokenStart--;
    // Bound expansion so long identifiers stay O(1)
    if (start - tokenStart > 64) return false;
  }
  while (tokenEnd < len && isTokenChar(outputText.charCodeAt(tokenEnd))) {
    tokenEnd++;
    if (tokenEnd - end > 64) return false;
  }

  if (tokenStart === start && tokenEnd === end) {
    return false;
  }

  const enclosingToken = outputText.slice(tokenStart, tokenEnd);
  return generatedSet.has(enclosingToken);
}

export function toSafeSnippet(matchValue: string): string {
  const singleLine = matchValue.replace(/\r?\n|\r/g, ' ');
  if (singleLine.length <= MAX_SNIPPET_LENGTH) {
    return singleLine;
  }
  return singleLine.slice(0, MAX_SNIPPET_LENGTH - 3) + '...';
}

export function recheckFinalOutput(params: {
  outputText: string;
  outputHighlights?: OutputHighlight[];
  rules: ReviewRules;
  replacementMap: ReplacementMapState;
  resolvedFindings: ResolvedFinding[];
}): RecheckFinding[] {
  const { outputText, rules, replacementMap, resolvedFindings } = params;

  if (outputText.length === 0) {
    return [];
  }

  const rawFindings = detectTextFindings({
    sourceId: '__output__',
    target: 'content',
    text: outputText,
    jsonValid: false,
    rules,
  });

  // Unlabeled suggestions cannot be rediscovered by the context detectors.
  // Use final offsets so filtered lines and omitted headings stay excluded.
  for (const h of params.outputHighlights ?? []) {
    const needsContext = h.category === 'possible_credential' || h.reason === ML_REASON;
    if (!needsContext || !h.category || h.kind !== 'suggested' || !h.lookupKey) continue;
    rawFindings.push({
      id: 'repeat:' + h.start, sourceId: '__output__', target: 'content',
      start: h.start, end: h.end, category: h.category, severity: 'suggest',
      reason: h.reason ?? 'Possible repeated credential', matchValue: h.lookupKey,
      lookupKey: h.lookupKey, labelPrefix: '', userDefined: false,
    });
  }

  const findings = resolveOverlaps(rawFindings, rules);

  const userKeptKeys = new Set<string>();
  for (let i = 0; i < resolvedFindings.length; i++) {
    const f = resolvedFindings[i]!;
    if (f.action === 'keep' && f.userOverride) {
      userKeptKeys.add(makeDecisionKey(f.category, f.lookupKey));
    }
  }

  const generatedSet = new Set<string>();
  for (const key in replacementMap.entries) {
    if (Object.prototype.hasOwnProperty.call(replacementMap.entries, key)) {
      const val = replacementMap.entries[key];
      if (val !== undefined) {
        generatedSet.add(val);
      }
    }
  }
  const hasGeneratedEntries = generatedSet.size > 0;
  const recheck: RecheckFinding[] = [];

  for (let i = 0; i < findings.length; i++) {
    const f = findings[i]!;

    if (hasGeneratedEntries) {
      if (generatedSet.has(f.matchValue)) {
        continue;
      }
      if (isWithinGeneratedPlaceholder(outputText, f.start, f.end, generatedSet)) {
        continue;
      }
    }

    const decisionKey = makeDecisionKey(f.category, f.lookupKey);
    const valueDecision = rules.valueDecisions[decisionKey];
    const categoryDecision = rules.categoryDecisions[f.category];

    const keptByUser =
      valueDecision === 'keep' ||
      (categoryDecision === 'keep' && valueDecision !== 'mask') ||
      userKeptKeys.has(decisionKey);

    recheck.push({
      start: f.start,
      end: f.end,
      category: f.category,
      severity: f.severity,
      reason: f.reason,
      snippet: toSafeSnippet(f.matchValue),
      keptByUser,
    });
  }

  return recheck;
}
