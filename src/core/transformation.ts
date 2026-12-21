import { runCleanupPipeline } from './cleanup.ts';
import { compactJsonRaw, escapeJsonStringContent } from './json-cst.ts';
import type {
  CleanupOptions,
  OutputHighlight,
  ResolvedFinding,
  SourceItem,
  SourceTransformResult,
} from './types.ts';

interface SubHighlight {
  relStart: number;
  relEnd: number;
  kind: 'masked' | 'suggested';
  category: ResolvedFinding['category'];
  reason: string;
  lookupKey: string;
  matchValue: string;
  replacementLabel?: string;
  userKept?: boolean;
}

interface TextEdit {
  start: number;
  end: number;
  replacement: string;
  highlights: SubHighlight[];
  replacementCount: number;
  jsonTypeChange: number;
}

function isJsonWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * Remaps highlight spans from `redactedJson` to `compactJsonRaw(redactedJson)`
 * in a single O(n + h log h) pass by tracking whitespace bytes removed outside
 * RFC 8259 strings.
 */
function remapHighlightsAfterCompact(
  redactedJson: string,
  highlights: OutputHighlight[],
): OutputHighlight[] {
  if (highlights.length === 0) return highlights;

  const points: Array<{ offset: number; idx: number; isEnd: boolean }> = [];
  for (let i = 0; i < highlights.length; i++) {
    const h = highlights[i]!;
    points.push({ offset: h.start, idx: i, isEnd: false });
    points.push({ offset: h.end, idx: i, isEnd: true });
  }
  points.sort((a, b) => a.offset - b.offset);

  const mappedStarts = new Int32Array(highlights.length);
  const mappedEnds = new Int32Array(highlights.length);

  let inString = false;
  let escaped = false;
  let removed = 0;
  let p = 0;
  const pLen = points.length;
  const textLen = redactedJson.length;

  for (let i = 0; i < textLen && p < pLen; i++) {
    while (p < pLen && points[p]!.offset === i) {
      const pt = points[p]!;
      const mapped = i - removed;
      if (pt.isEnd) {
        mappedEnds[pt.idx] = mapped;
      } else {
        mappedStarts[pt.idx] = mapped;
      }
      p++;
    }
    if (p >= pLen) break;

    const ch = redactedJson.charCodeAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === 0x5c) {
        escaped = true;
      } else if (ch === 0x22) {
        inString = false;
      }
    } else if (ch === 0x22) {
      inString = true;
    } else if (isJsonWhitespace(ch)) {
      removed++;
    }
  }

  // Flush any boundary points at EOF (or past EOF)
  while (p < pLen) {
    const pt = points[p]!;
    const mapped = Math.min(pt.offset, textLen) - removed;
    if (pt.isEnd) {
      mappedEnds[pt.idx] = mapped;
    } else {
      mappedStarts[pt.idx] = mapped;
    }
    p++;
  }

  const result: OutputHighlight[] = [];
  for (let i = 0; i < highlights.length; i++) {
    const orig = highlights[i]!;
    const start = mappedStarts[i]!;
    const end = mappedEnds[i]!;
    if (end > start) {
      result.push({
        start,
        end,
        kind: orig.kind,
        category: orig.category,
        reason: orig.reason,
        lookupKey: orig.lookupKey,
        matchValue: orig.matchValue,
        replacementLabel: orig.replacementLabel,
        userKept: orig.userKept,
      });
    }
  }
  return result;
}

function applySimpleReplacements(
  text: string,
  findings: ResolvedFinding[],
): { text: string; highlights: OutputHighlight[]; count: number } {
  if (findings.length === 0) {
    return { text, highlights: [], count: 0 };
  }

  const sorted = findings
    .filter((f) => f.end > f.start && f.replacementLabel !== undefined)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (sorted.length === 0) {
    return { text, highlights: [], count: 0 };
  }

  const chunks: string[] = [];
  const highlights: OutputHighlight[] = [];
  let cursor = 0;
  let outOffset = 0;
  let count = 0;

  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i]!;
    const label = f.replacementLabel!;
    if (f.start < cursor) {
      // Defensive guard against unexpected overlap
      continue;
    }
    if (f.start > cursor) {
      const slice = text.slice(cursor, f.start);
      chunks.push(slice);
      outOffset += slice.length;
    }
    chunks.push(label);
    highlights.push({
      start: outOffset,
      end: outOffset + label.length,
      kind: 'masked',
      category: f.category,
      reason: f.reason,
      lookupKey: f.lookupKey,
      matchValue: f.matchValue,
      replacementLabel: label,
    });
    outOffset += label.length;
    cursor = f.end;
    count++;
  }

  if (cursor < text.length) {
    chunks.push(text.slice(cursor));
  }

  return {
    text: chunks.join(''),
    highlights,
    count,
  };
}

function buildJsonLeafEdit(leafFindings: ResolvedFinding[]): TextEdit | null {
  const first = leafFindings[0];
  if (!first || !first.jsonInfo) return null;

  const { rawStart, rawEnd, valueType, decodedValue } = first.jsonInfo;

  // Non-string primitive leaves (number, boolean, null): wrap label in quotes for valid JSON
  if (valueType !== 'string') {
    if (first.action !== 'mask' || first.replacementLabel === undefined) {
      // Unmasked suggestion or user-kept highlight without modifying JSON text
      return {
        start: rawStart,
        end: rawEnd,
        replacement: decodedValue,
        highlights: [
          {
            relStart: 0,
            relEnd: decodedValue.length,
            kind: 'suggested',
            category: first.category,
            reason: first.reason,
            lookupKey: first.lookupKey,
            matchValue: first.matchValue,
            userKept: first.userOverride && first.action === 'keep' ? true : undefined,
          },
        ],
        replacementCount: 0,
        jsonTypeChange: 0,
      };
    }
    const label = first.replacementLabel;
    const escaped = escapeJsonStringContent(label);
    const replacement = `"${escaped}"`;
    return {
      start: rawStart,
      end: rawEnd,
      replacement,
      highlights: [
        {
          relStart: 0,
          relEnd: replacement.length,
          kind: 'masked',
          category: first.category,
          reason: first.reason,
          lookupKey: first.lookupKey,
          matchValue: first.matchValue,
          replacementLabel: label,
        },
      ],
      replacementCount: 1,
      jsonTypeChange: valueType === 'number' || valueType === 'boolean' ? 1 : 0,
    };
  }

  // String leaf: check if any finding covers the entire decoded string
  const wholeMatch = leafFindings.find((f) => {
    const info = f.jsonInfo;
    if (!info) return false;
    return (
      info.innerStart === undefined ||
      info.innerEnd === undefined ||
      (info.innerStart === 0 && info.innerEnd === decodedValue.length)
    );
  });

  if (wholeMatch) {
    if (wholeMatch.action === 'mask' && wholeMatch.replacementLabel !== undefined) {
      const escaped = escapeJsonStringContent(wholeMatch.replacementLabel);
      const replacement = `"${escaped}"`;
      return {
        start: rawStart,
        end: rawEnd,
        replacement,
        highlights:
          escaped.length > 0
            ? [
                {
                  relStart: 1,
                  relEnd: 1 + escaped.length,
                  kind: 'masked',
                  category: wholeMatch.category,
                  reason: wholeMatch.reason,
                  lookupKey: wholeMatch.lookupKey,
                  matchValue: wholeMatch.matchValue,
                  replacementLabel: wholeMatch.replacementLabel,
                },
              ]
            : [],
        replacementCount: 1,
        jsonTypeChange: 0,
      };
    }
    // Whole-string unmasked suggestion or user-kept value: preserve raw JSON slice verbatim
    return {
      start: rawStart,
      end: rawEnd,
      replacement: '', // Signal to caller to keep original raw slice verbatim
      highlights:
        rawEnd - rawStart > 2
          ? [
              {
                relStart: 1,
                relEnd: rawEnd - rawStart - 1,
                kind: 'suggested',
                category: wholeMatch.category,
                reason: wholeMatch.reason,
                lookupKey: wholeMatch.lookupKey,
                matchValue: wholeMatch.matchValue,
                userKept:
                  wholeMatch.userOverride && wholeMatch.action === 'keep' ? true : undefined,
              },
            ]
          : [],
      replacementCount: 0,
      jsonTypeChange: 0,
    };
  }

  // Substring finding(s) inside decodedValue
  const innerSorted = leafFindings
    .filter(
      (f) =>
        f.jsonInfo !== undefined &&
        f.jsonInfo.innerStart !== undefined &&
        f.jsonInfo.innerEnd !== undefined &&
        f.jsonInfo.innerEnd > f.jsonInfo.innerStart &&
        (f.action === 'mask' ? f.replacementLabel !== undefined : true),
    )
    .sort((a, b) => a.jsonInfo!.innerStart! - b.jsonInfo!.innerStart! || a.jsonInfo!.innerEnd! - b.jsonInfo!.innerEnd!);

  if (innerSorted.length === 0) return null;

  const hasAnyMasked = innerSorted.some((f) => f.action === 'mask');
  if (!hasAnyMasked) {
    // Only suggested highlights inside string: preserve raw slice verbatim if no escapes shift offsets
    const rawChunks: string[] = ['"'];
    const subHighlights: SubHighlight[] = [];
    let innerCursor = 0;
    let relOffset = 1;
    for (let i = 0; i < innerSorted.length; i++) {
      const f = innerSorted[i]!;
      const s = f.jsonInfo!.innerStart!;
      const e = f.jsonInfo!.innerEnd!;
      if (s < innerCursor || s > decodedValue.length) continue;
      if (s > innerCursor) {
        const beforeEscaped = escapeJsonStringContent(decodedValue.slice(innerCursor, s));
        rawChunks.push(beforeEscaped);
        relOffset += beforeEscaped.length;
      }
      const spanEscaped = escapeJsonStringContent(decodedValue.slice(s, Math.min(e, decodedValue.length)));
      rawChunks.push(spanEscaped);
      if (spanEscaped.length > 0) {
        subHighlights.push({
          relStart: relOffset,
          relEnd: relOffset + spanEscaped.length,
          kind: 'suggested',
          category: f.category,
          reason: f.reason,
          lookupKey: f.lookupKey,
          matchValue: f.matchValue,
          userKept: f.userOverride && f.action === 'keep' ? true : undefined,
        });
      }
      relOffset += spanEscaped.length;
      innerCursor = Math.min(e, decodedValue.length);
    }
    if (innerCursor < decodedValue.length) {
      rawChunks.push(escapeJsonStringContent(decodedValue.slice(innerCursor)));
    }
    rawChunks.push('"');
    const rebuilt = rawChunks.join('');
    // Only emit highlight offsets when rebuilt matches raw length (guarantees zero JSON text mutation)
    if (rebuilt.length !== rawEnd - rawStart) return null;
    return {
      start: rawStart,
      end: rawEnd,
      replacement: '',
      highlights: subHighlights,
      replacementCount: 0,
      jsonTypeChange: 0,
    };
  }

  const rawChunks: string[] = ['"'];
  const subHighlights: SubHighlight[] = [];
  let innerCursor = 0;
  let relOffset = 1; // After opening quote
  let applied = 0;

  for (let i = 0; i < innerSorted.length; i++) {
    const f = innerSorted[i]!;
    const s = f.jsonInfo!.innerStart!;
    const e = f.jsonInfo!.innerEnd!;
    if (s < innerCursor || s > decodedValue.length) continue;

    if (s > innerCursor) {
      const beforeEscaped = escapeJsonStringContent(decodedValue.slice(innerCursor, s));
      rawChunks.push(beforeEscaped);
      relOffset += beforeEscaped.length;
    }

    if (f.action === 'mask' && f.replacementLabel !== undefined) {
      const labelEscaped = escapeJsonStringContent(f.replacementLabel);
      rawChunks.push(labelEscaped);
      if (labelEscaped.length > 0) {
        subHighlights.push({
          relStart: relOffset,
          relEnd: relOffset + labelEscaped.length,
          kind: 'masked',
          category: f.category,
          reason: f.reason,
          lookupKey: f.lookupKey,
          matchValue: f.matchValue,
          replacementLabel: f.replacementLabel,
        });
      }
      relOffset += labelEscaped.length;
      applied++;
    } else {
      const origEscaped = escapeJsonStringContent(decodedValue.slice(s, Math.min(e, decodedValue.length)));
      rawChunks.push(origEscaped);
      if (origEscaped.length > 0) {
        subHighlights.push({
          relStart: relOffset,
          relEnd: relOffset + origEscaped.length,
          kind: 'suggested',
          category: f.category,
          reason: f.reason,
          lookupKey: f.lookupKey,
          matchValue: f.matchValue,
          userKept: f.userOverride && f.action === 'keep' ? true : undefined,
        });
      }
      relOffset += origEscaped.length;
    }
    innerCursor = Math.min(e, decodedValue.length);
  }

  if (applied === 0) return null;

  if (innerCursor < decodedValue.length) {
    rawChunks.push(escapeJsonStringContent(decodedValue.slice(innerCursor)));
  }
  rawChunks.push('"');

  return {
    start: rawStart,
    end: rawEnd,
    replacement: rawChunks.join(''),
    highlights: subHighlights,
    replacementCount: applied,
    jsonTypeChange: 0,
  };
}

function transformJsonContent(
  text: string,
  maskedContentFindings: ResolvedFinding[],
  compactJson: boolean,
): {
  text: string;
  highlights: OutputHighlight[];
  replacementCount: number;
  jsonTypeChanges: number;
} {
  let redactedText = text;
  let highlights: OutputHighlight[] = [];
  let replacementCount = 0;
  let jsonTypeChanges = 0;

  if (maskedContentFindings.length > 0) {
    const leafGroups = new Map<string, ResolvedFinding[]>();
    const edits: TextEdit[] = [];

    for (let i = 0; i < maskedContentFindings.length; i++) {
      const f = maskedContentFindings[i]!;
      if (f.jsonInfo) {
        const key = `${f.jsonInfo.rawStart}:${f.jsonInfo.rawEnd}`;
        let group = leafGroups.get(key);
        if (!group) {
          group = [];
          leafGroups.set(key, group);
        }
        group.push(f);
      } else if (f.end > f.start && f.replacementLabel !== undefined) {
        // Fallback: direct span replacement on raw JSON text
        const label = f.replacementLabel;
        edits.push({
          start: f.start,
          end: f.end,
          replacement: label,
          highlights: [
            {
              relStart: 0,
              relEnd: label.length,
              kind: 'masked',
              category: f.category,
              reason: f.reason,
              lookupKey: f.lookupKey,
              matchValue: f.matchValue,
              replacementLabel: label,
            },
          ],
          replacementCount: 1,
          jsonTypeChange: 0,
        });
      }
    }

    for (const group of leafGroups.values()) {
      const edit = buildJsonLeafEdit(group);
      if (edit) edits.push(edit);
    }

    edits.sort((a, b) => a.start - b.start || a.end - b.end);

    if (edits.length > 0) {
      const chunks: string[] = [];
      let cursor = 0;
      let outOffset = 0;

      for (let i = 0; i < edits.length; i++) {
        const edit = edits[i]!;
        if (edit.start < cursor) continue;

        if (edit.start > cursor) {
          const slice = text.slice(cursor, edit.start);
          chunks.push(slice);
          outOffset += slice.length;
        }

        const effectiveReplacement =
          edit.replacementCount === 0 && edit.replacement === ''
            ? text.slice(edit.start, edit.end)
            : edit.replacement;
        chunks.push(effectiveReplacement);
        for (let h = 0; h < edit.highlights.length; h++) {
          const sh = edit.highlights[h]!;
          highlights.push({
            start: outOffset + sh.relStart,
            end: outOffset + sh.relEnd,
            kind: sh.kind,
            category: sh.category,
            reason: sh.reason,
            lookupKey: sh.lookupKey,
            matchValue: sh.matchValue,
            replacementLabel: sh.replacementLabel,
            userKept: sh.userKept,
          });
        }

        outOffset += effectiveReplacement.length;
        cursor = edit.end;
        replacementCount += edit.replacementCount;
        jsonTypeChanges += edit.jsonTypeChange;
      }

      if (cursor < text.length) {
        chunks.push(text.slice(cursor));
      }

      redactedText = chunks.join('');
    }
  }

  // Step 5: Optional compact JSON
  if (compactJson) {
    const compacted = compactJsonRaw(redactedText);
    if (compacted !== redactedText && highlights.length > 0) {
      highlights = remapHighlightsAfterCompact(redactedText, highlights);
    }
    redactedText = compacted;
  }

  return {
    text: redactedText,
    highlights,
    replacementCount,
    jsonTypeChanges,
  };
}

export function transformSource(params: {
  source: SourceItem;
  findings: ResolvedFinding[];
  cleanup: CleanupOptions;
}): SourceTransformResult {
  const { source, findings, cleanup } = params;

  const activeContentFindings: ResolvedFinding[] = [];
  const maskedNameFindings: ResolvedFinding[] = [];

  for (let i = 0; i < findings.length; i++) {
    const f = findings[i]!;
    const isMasked = f.action === 'mask' && f.replacementLabel !== undefined;
    const isPendingSuggestion = !isMasked && f.severity === 'suggest' && !f.userOverride;
    const isUserKept = !isMasked && f.userOverride && f.action === 'keep';
    if (!isMasked && !isPendingSuggestion && !isUserKept) continue;
    if (f.target === 'name') {
      if (isMasked) maskedNameFindings.push(f);
    } else {
      activeContentFindings.push(f);
    }
  }

  // Redact source name
  const nameResult = applySimpleReplacements(source.name, maskedNameFindings);

  // Valid JSON path: preserve exact JSON structure, apply CST leaf replacements + optional compact
  if (source.jsonValid) {
    const jsonResult = transformJsonContent(
      source.content,
      activeContentFindings,
      cleanup.compactJson,
    );

    return {
      sourceId: source.id,
      originalName: source.name,
      transformedName: nameResult.text,
      transformedContent: jsonResult.text,
      format: source.format,
      jsonValid: true,
      invalidJsonNotice: source.invalidJsonNotice,
      replacementCount: jsonResult.replacementCount + nameResult.count,
      repeatedLinesCollapsed: 0,
      jsonTypeChanges: jsonResult.jsonTypeChanges,
      affectedLines: [],
      contentHighlights: jsonResult.highlights,
      nameHighlights: nameResult.highlights,
    };
  }

  // Non-JSON path: Steps 1-3 (cleanup) -> Step 4 (redaction)
  const cleanupResult = runCleanupPipeline({
    source,
    maskedFindings: activeContentFindings,
    cleanup,
  });

  const cleanText = cleanupResult.text;
  const spans = cleanupResult.spans;
  const repeatHighlights = cleanupResult.repeatHighlights;

  // Byte-for-byte identity when nothing is masked/suggested and no cleanup changed text
  if (spans.length === 0) {
    return {
      sourceId: source.id,
      originalName: source.name,
      transformedName: nameResult.text,
      transformedContent: cleanText,
      format: source.format,
      jsonValid: false,
      invalidJsonNotice: source.invalidJsonNotice,
      replacementCount: nameResult.count,
      repeatedLinesCollapsed: cleanupResult.repeatedLinesCollapsed,
      jsonTypeChanges: 0,
      affectedLines: cleanupResult.affectedLines,
      contentHighlights: repeatHighlights,
      nameHighlights: nameResult.highlights,
    };
  }

  // Single O(n) splice merging masked/suggested highlights and shifted repeatHighlights in sorted order
  const chunks: string[] = [];
  const contentHighlights: OutputHighlight[] = [];
  let cursor = 0;
  let outOffset = 0;
  let repIdx = 0;
  let contentReplacementCount = 0;

  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i]!;
    if (sp.start < cursor || sp.end <= sp.start) continue;
    const isMasked = sp.finding.action === 'mask' && sp.finding.replacementLabel !== undefined;

    // Emit any repeatHighlights that finish before this span begins
    const deltaBefore = outOffset - cursor;
    while (repIdx < repeatHighlights.length && repeatHighlights[repIdx]!.end <= sp.start) {
      const rh = repeatHighlights[repIdx]!;
      contentHighlights.push({
        start: rh.start + deltaBefore,
        end: rh.end + deltaBefore,
        kind: rh.kind,
      });
      repIdx++;
    }

    if (sp.start > cursor) {
      const slice = cleanText.slice(cursor, sp.start);
      chunks.push(slice);
      outOffset += slice.length;
    }

    if (isMasked) {
      const label = sp.finding.quoteReplacement
        ? JSON.stringify(sp.finding.replacementLabel!)
        : sp.finding.replacementLabel!;
      chunks.push(label);
      contentHighlights.push({
        start: outOffset,
        end: outOffset + label.length,
        kind: 'masked',
        category: sp.finding.category,
        reason: sp.finding.reason,
        lookupKey: sp.finding.lookupKey,
        matchValue: sp.finding.matchValue,
        replacementLabel: label,
      });
      outOffset += label.length;
      contentReplacementCount++;
    } else {
      const origSlice = cleanText.slice(sp.start, sp.end);
      chunks.push(origSlice);
      contentHighlights.push({
        start: outOffset,
        end: outOffset + origSlice.length,
        kind: 'suggested',
        category: sp.finding.category,
        reason: sp.finding.reason,
        lookupKey: sp.finding.lookupKey,
        matchValue: sp.finding.matchValue,
        userKept:
          sp.finding.userOverride && sp.finding.action === 'keep' ? true : undefined,
      });
      outOffset += origSlice.length;
    }
    cursor = sp.end;
  }

  const finalDelta = outOffset - cursor;
  while (repIdx < repeatHighlights.length) {
    const rh = repeatHighlights[repIdx]!;
    contentHighlights.push({
      start: rh.start + finalDelta,
      end: rh.end + finalDelta,
      kind: rh.kind,
    });
    repIdx++;
  }

  if (cursor < cleanText.length) {
    chunks.push(cleanText.slice(cursor));
  }

  return {
    sourceId: source.id,
    originalName: source.name,
    transformedName: nameResult.text,
    transformedContent: chunks.join(''),
    format: source.format,
    jsonValid: false,
    invalidJsonNotice: source.invalidJsonNotice,
    replacementCount: contentReplacementCount + nameResult.count,
    repeatedLinesCollapsed: cleanupResult.repeatedLinesCollapsed,
    jsonTypeChanges: 0,
    affectedLines: cleanupResult.affectedLines,
    contentHighlights,
    nameHighlights: nameResult.highlights,
  };
}
