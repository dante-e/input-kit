import type {
  AffectedLine,
  CleanupOptions,
  OutputHighlight,
  ResolvedFinding,
  SourceItem,
} from './types.ts';

export interface TranslatedSpan {
  finding: ResolvedFinding;
  start: number;
  end: number;
}

export interface CleanupStageResult {
  text: string;
  spans: TranslatedSpan[];
  affectedLines: AffectedLine[];
  repeatedLinesCollapsed: number;
  /** Highlight spans for appended "  [N occurrences]" suffixes in `text` */
  repeatHighlights: OutputHighlight[];
}

const MAX_AFFECTED_LINES = 500;
const MAX_PREVIEW_TEXT = 240;

function truncateLine(text: string): string {
  if (text.length <= MAX_PREVIEW_TEXT) return text;
  return text.slice(0, MAX_PREVIEW_TEXT - 3) + '...';
}

function isParamByte(code: number): boolean {
  return code >= 0x30 && code <= 0x3f;
}

function isIntermediateByte(code: number): boolean {
  return code >= 0x20 && code <= 0x2f;
}

function isCsiFinalByte(code: number): boolean {
  return code >= 0x40 && code <= 0x7e;
}

function isEscFinalByte(code: number): boolean {
  return code >= 0x30 && code <= 0x7e;
}

/**
 * Returns the exclusive end offset of an ANSI escape sequence starting at `pos`,
 * or -1 if `text[pos]` does not start a recognized ANSI sequence.
 * Never executes or interprets terminal commands.
 *
 * `scan` belongs to one pass over `text`. It remembers where a search for a missing
 * terminator gave up, so a line full of unterminated codes is searched only once.
 */
function matchAnsiSequenceEnd(text: string, pos: number, scan: { unterminatedTo: number }): number {
  const len = text.length;
  const code = text.charCodeAt(pos);

  // 8-bit C1 CSI (U+009B)
  if (code === 0x9b) {
    let j = pos + 1;
    while (j < len && isParamByte(text.charCodeAt(j))) j++;
    while (j < len && isIntermediateByte(text.charCodeAt(j))) j++;
    if (j < len && isCsiFinalByte(text.charCodeAt(j))) {
      return j + 1;
    }
    return -1;
  }

  if (code !== 0x1b) return -1;
  if (pos + 1 >= len) return -1;

  const next = text.charCodeAt(pos + 1);

  // CSI: ESC [ params intermediates final
  if (next === 0x5b) {
    let j = pos + 2;
    while (j < len && isParamByte(text.charCodeAt(j))) j++;
    while (j < len && isIntermediateByte(text.charCodeAt(j))) j++;
    if (j < len && isCsiFinalByte(text.charCodeAt(j))) {
      return j + 1;
    }
    return -1;
  }

  // OSC: ESC ] ... (BEL or ST = ESC \)
  // Stop at CR/LF to prevent malformed unterminated OSC from consuming an entire log.
  if (next === 0x5d) {
    if (pos < scan.unterminatedTo) return -1;
    let j = pos + 2;
    while (j < len) {
      const ch = text.charCodeAt(j);
      if (ch === 0x07) return j + 1;
      if (ch === 0x1b && j + 1 < len && text.charCodeAt(j + 1) === 0x5c) {
        return j + 2;
      }
      if (ch === 0x0a || ch === 0x0d) break;
      j++;
    }
    scan.unterminatedTo = j;
    return -1;
  }

  // DCS (P), SOS (X), PM (^), APC (_): terminated by ST (ESC \) or BEL
  if (next === 0x50 || next === 0x58 || next === 0x5e || next === 0x5f) {
    if (pos < scan.unterminatedTo) return -1;
    let j = pos + 2;
    while (j < len) {
      const ch = text.charCodeAt(j);
      if (ch === 0x07) return j + 1;
      if (ch === 0x1b && j + 1 < len && text.charCodeAt(j + 1) === 0x5c) {
        return j + 2;
      }
      if (ch === 0x0a || ch === 0x0d) break;
      j++;
    }
    scan.unterminatedTo = j;
    return -1;
  }

  // 3-byte nF escape sequences (e.g. ESC ( B, ESC # 8)
  if (isIntermediateByte(next)) {
    let j = pos + 1;
    while (j < len && isIntermediateByte(text.charCodeAt(j))) j++;
    if (j < len && isEscFinalByte(text.charCodeAt(j))) {
      return j + 1;
    }
    return -1;
  }

  // 2-byte ESC sequence (ESC followed by 0x40..0x7E)
  if (isCsiFinalByte(next)) {
    return pos + 2;
  }

  return -1;
}

interface RemovedRangeMap {
  starts: number[];
  ends: number[];
  /** Prefix sum of removed character lengths up to and including index i */
  prefixRemoved: number[];
  origLength: number;
  strippedLength: number;
}

function createOffsetMapper(map: RemovedRangeMap): (origOffset: number) => number {
  const { starts, ends, prefixRemoved, origLength, strippedLength } = map;
  const count = starts.length;
  if (count === 0) {
    return (origOffset: number) => {
      if (origOffset <= 0) return 0;
      if (origOffset >= origLength) return origLength;
      return origOffset;
    };
  }

  return (origOffset: number): number => {
    if (origOffset <= 0) return 0;
    if (origOffset >= origLength) return strippedLength;

    // Binary search for the last range with starts[mid] <= origOffset
    let lo = 0;
    let hi = count - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid]! <= origOffset) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (idx === -1) {
      return origOffset;
    }

    const rStart = starts[idx]!;
    const rEnd = ends[idx]!;
    const removedBefore = idx > 0 ? prefixRemoved[idx - 1]! : 0;

    if (origOffset < rEnd) {
      // Inside a stripped escape sequence: snap to the collapsed boundary
      return rStart - removedBefore;
    }

    return origOffset - prefixRemoved[idx]!;
  };
}

function stripAnsiInternal(
  text: string,
  sourceId?: string,
  affectedLines?: AffectedLine[],
): {
  text: string;
  mapOffset: (origOffset: number) => number;
  changed: boolean;
} {
  const len = text.length;
  const firstEsc = text.indexOf('\x1b');
  const firstCsi = text.indexOf('\x9b');

  if (firstEsc === -1 && firstCsi === -1) {
    return {
      text,
      mapOffset: (origOffset: number) => {
        if (origOffset <= 0) return 0;
        if (origOffset >= len) return len;
        return origOffset;
      },
      changed: false,
    };
  }

  let scanStart: number;
  if (firstEsc === -1) scanStart = firstCsi;
  else if (firstCsi === -1) scanStart = firstEsc;
  else scanStart = firstEsc < firstCsi ? firstEsc : firstCsi;

  const chunks: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const prefixRemoved: number[] = [];

  const scan = { unterminatedTo: 0 };
  let cursor = 0;
  let totalRemoved = 0;
  let i = scanStart;

  const recordLines = sourceId !== undefined && affectedLines !== undefined;
  let currentLineNum = 1;
  let currentLineStart = 0;
  let lastRecordedLineNum = -1;

  // Count newlines before scanStart only when we need affectedLines
  if (recordLines && affectedLines.length < MAX_AFFECTED_LINES) {
    for (let k = 0; k < scanStart; k++) {
      if (text.charCodeAt(k) === 0x0a) {
        currentLineNum++;
        currentLineStart = k + 1;
      }
    }
  }

  while (i < len) {
    const ch = text.charCodeAt(i);
    if (ch === 0x0a && recordLines) {
      currentLineNum++;
      currentLineStart = i + 1;
      i++;
      continue;
    }

    if (ch === 0x1b || ch === 0x9b) {
      const seqEnd = matchAnsiSequenceEnd(text, i, scan);
      if (seqEnd !== -1) {
        if (i > cursor) {
          chunks.push(text.slice(cursor, i));
        }

        // Coalesce adjacent removed ranges for a smaller offset table
        const lastIdx = starts.length - 1;
        if (lastIdx >= 0 && ends[lastIdx] === i) {
          ends[lastIdx] = seqEnd;
          totalRemoved += seqEnd - i;
          prefixRemoved[lastIdx] = totalRemoved;
        } else {
          starts.push(i);
          ends.push(seqEnd);
          totalRemoved += seqEnd - i;
          prefixRemoved.push(totalRemoved);
        }

        if (
          recordLines &&
          currentLineNum !== lastRecordedLineNum &&
          affectedLines.length < MAX_AFFECTED_LINES
        ) {
          lastRecordedLineNum = currentLineNum;
          let lineEnd = text.indexOf('\n', currentLineStart);
          if (lineEnd === -1) lineEnd = len;
          let contentEnd = lineEnd;
          if (contentEnd > currentLineStart && text.charCodeAt(contentEnd - 1) === 0x0d) {
            contentEnd--;
          }
          const origLine = text.slice(currentLineStart, contentEnd);
          affectedLines.push({
            sourceId,
            lineNumber: currentLineNum,
            reason: 'ansi_stripped',
            originalText: truncateLine(origLine),
          });
        }

        cursor = seqEnd;
        i = seqEnd;
        continue;
      }
    }

    i++;
  }

  if (totalRemoved === 0) {
    return {
      text,
      mapOffset: (origOffset: number) => {
        if (origOffset <= 0) return 0;
        if (origOffset >= len) return len;
        return origOffset;
      },
      changed: false,
    };
  }

  if (cursor < len) {
    chunks.push(text.slice(cursor));
  }

  const stripped = chunks.join('');
  const mapOffset = createOffsetMapper({
    starts,
    ends,
    prefixRemoved,
    origLength: len,
    strippedLength: stripped.length,
  });

  // Backfill resultingText for ansi_stripped entries without extra allocations if small
  if (recordLines && affectedLines.length > 0) {
    // Only entries we just pushed lack resultingText
    for (let idx = affectedLines.length - 1; idx >= 0; idx--) {
      const entry = affectedLines[idx]!;
      if (entry.reason !== 'ansi_stripped' || entry.resultingText !== undefined) {
        break;
      }
      entry.resultingText = truncateLine(stripAnsiSimple(entry.originalText));
    }
  }

  return { text: stripped, mapOffset, changed: true };
}

function stripAnsiSimple(line: string): string {
  const len = line.length;
  const parts: string[] = [];
  const scan = { unterminatedTo: 0 };
  let cursor = 0;
  let i = 0;
  while (i < len) {
    const ch = line.charCodeAt(i);
    if (ch === 0x1b || ch === 0x9b) {
      const seqEnd = matchAnsiSequenceEnd(line, i, scan);
      if (seqEnd !== -1) {
        if (i > cursor) parts.push(line.slice(cursor, i));
        cursor = seqEnd;
        i = seqEnd;
        continue;
      }
    }
    i++;
  }
  if (cursor === 0) return line;
  if (cursor < len) parts.push(line.slice(cursor));
  return parts.join('');
}

export interface AnsiFreeText {
  text: string;
  /** Turns a span in `text` into the span it came from, including codes inside it. */
  toOriginal: (start: number, end: number) => { start: number; end: number };
}

/**
 * Text without ANSI codes, for detectors to read. A color code in the middle of
 * `password=<red>value` would otherwise hide the value from every rule.
 * Returns null when there is nothing to strip.
 */
export function stripAnsiForScan(text: string): AnsiFreeText | null {
  if (!text.includes('\x1b') && !text.includes('\x9b')) return null;
  const chunks: string[] = [];
  /** Offset in the stripped text where each removed code was, and the total removed so far. */
  const cuts: number[] = [];
  const removed: number[] = [];
  const scan = { unterminatedTo: 0 };
  let cursor = 0;
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch !== 0x1b && ch !== 0x9b) continue;
    const end = matchAnsiSequenceEnd(text, i, scan);
    if (end === -1) continue;
    chunks.push(text.slice(cursor, i));
    cuts.push(i - total);
    total += end - i;
    removed.push(total);
    cursor = end;
    i = end - 1;
  }
  if (total === 0) return null;
  chunks.push(text.slice(cursor));

  const originalIndex = (offset: number): number => {
    let lo = 0;
    let hi = cuts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cuts[mid]! <= offset) lo = mid + 1;
      else hi = mid;
    }
    return offset + (lo > 0 ? removed[lo - 1]! : 0);
  };
  return {
    text: chunks.join(''),
    toOriginal: (start, end) => ({
      start: originalIndex(start),
      end: end > start ? originalIndex(end - 1) + 1 : originalIndex(start),
    }),
  };
}

export function stripAnsiWithMap(text: string): {
  text: string;
  /** Maps original UTF-16 offset -> stripped UTF-16 offset (length = text.length + 1) */
  mapOffset: (origOffset: number) => number;
  changed: boolean;
} {
  return stripAnsiInternal(text);
}

// Anchored, non-backtracking timestamp prefix patterns:
// 1. Optional `[`
// 2. ISO-8601 | syslog | HH:MM:SS(.frac)
// 3. Matching `]` if opened with `[`
// 4. Trailing horizontal whitespace (tabs/spaces)
const TIMESTAMP_PREFIX_RE =
  /^(?:\[(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?|\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?)\]|(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?|\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?))[ \t]+/;

// Debug/trace level patterns checked after skipping an optional leading timestamp:
const DEBUG_LEVEL_START_RE =
  /^(?:[|:-][ \t]*)?(?:\[[ \t]*(?:DEBUG|TRACE|DBG|TRC)[ \t]*\]|\([ \t]*(?:DEBUG|TRACE|DBG|TRC)[ \t]*\)|(?:DEBUG|TRACE|DBG|TRC)(?=[ \t:|\]-]|$))/i;
const DEBUG_KV_RE =
  /\b(?:level|lvl|severity)=["']?(?:debug|trace|dbg|trc)["']?(?=[ \t,;|\]]|$)/i;
const DEBUG_JSON_RE =
  /"(?:level|lvl|severity)"[ \t]*:[ \t]*"(?:debug|trace|dbg|trc)"/i;

function matchLeadingTimestampLength(line: string): number {
  if (line.length < 8) return 0;
  const first = line.charCodeAt(0);
  // Quick reject: timestamps start with digit, '[', or month letter (A-Z)
  const isDigit = first >= 0x30 && first <= 0x39;
  const isBracket = first === 0x5b;
  const isMonthInit =
    first === 0x4a || // J
    first === 0x46 || // F
    first === 0x4d || // M
    first === 0x41 || // A
    first === 0x53 || // S
    first === 0x4f || // O
    first === 0x4e || // N
    first === 0x44; // D
  if (!isDigit && !isBracket && !isMonthInit) return 0;

  const match = TIMESTAMP_PREFIX_RE.exec(line);
  return match ? match[0].length : 0;
}

function isDebugLine(body: string, precomputedTsLen?: number): boolean {
  if (body.length === 0) return false;
  const tsLen = precomputedTsLen ?? matchLeadingTimestampLength(body);
  const afterTs = tsLen > 0 ? body.slice(tsLen) : body;

  if (DEBUG_LEVEL_START_RE.test(afterTs)) {
    // Avoid dropping code assignments like "DEBUG = true" or "DEBUG=1"
    if (/^(?:DEBUG|TRACE|DBG|TRC)[ \t]*=/i.test(afterTs)) {
      return false;
    }
    return true;
  }

  // Structured key=value or JSON-in-log lines
  if (body.indexOf('=') !== -1 && DEBUG_KV_RE.test(body)) {
    return true;
  }
  if (body.indexOf('"') !== -1 && DEBUG_JSON_RE.test(body)) {
    return true;
  }

  return false;
}

export function runCleanupPipeline(params: {
  source: SourceItem;
  maskedFindings: ResolvedFinding[];
  cleanup: CleanupOptions;
}): CleanupStageResult {
  const { source, maskedFindings, cleanup } = params;
  const origText = source.content;

  // Exact identity fast path for valid JSON or when no applicable cleanup option is active
  const canStripAnsi =
    cleanup.stripAnsi && (source.format === 'log' || source.format === 'text');
  const mayHaveAnsi =
    canStripAnsi && (origText.indexOf('\x1b') !== -1 || origText.indexOf('\x9b') !== -1);
  const hasLineStep =
    cleanup.filterDebugLines || cleanup.stripTimestamps || cleanup.collapseRepeats;

  if (source.jsonValid || (!mayHaveAnsi && !hasLineStep)) {
    const spans: TranslatedSpan[] = maskedFindings
      .filter((f) => f.end > f.start)
      .map((finding) => ({ finding, start: finding.start, end: finding.end }))
      .sort((a, b) => a.start - b.start || a.end - b.end);

    return {
      text: origText,
      spans,
      affectedLines: [],
      repeatedLinesCollapsed: 0,
      repeatHighlights: [],
    };
  }

  const affectedLines: AffectedLine[] = [];

  // Step 1: Strip ANSI escape sequences
  let workingText = origText;
  let workingSpans: TranslatedSpan[];

  if (mayHaveAnsi) {
    const ansiRes = stripAnsiInternal(origText, source.id, affectedLines);
    workingText = ansiRes.text;
    workingSpans = [];
    for (let i = 0; i < maskedFindings.length; i++) {
      const f = maskedFindings[i]!;
      const ns = ansiRes.mapOffset(f.start);
      const ne = ansiRes.mapOffset(f.end);
      if (ne > ns) {
        workingSpans.push({ finding: f, start: ns, end: ne });
      }
    }
    workingSpans.sort((a, b) => a.start - b.start || a.end - b.end);
  } else {
    workingSpans = maskedFindings
      .filter((f) => f.end > f.start)
      .map((finding) => ({ finding, start: finding.start, end: finding.end }))
      .sort((a, b) => a.start - b.start || a.end - b.end);
  }

  // If no line filtering or repeat collapse is enabled, Step 1 is complete.
  if (!hasLineStep) {
    return {
      text: workingText,
      spans: workingSpans,
      affectedLines,
      repeatedLinesCollapsed: 0,
      repeatHighlights: [],
    };
  }

  // Steps 2 & 3: Single streaming pass over lines preserving exact CRLF vs LF endings.
  const len = workingText.length;
  const outChunks: string[] = [];
  const outSpans: TranslatedSpan[] = [];
  const repeatHighlights: OutputHighlight[] = [];

  let outOffset = 0;
  let repeatedLinesCollapsed = 0;
  let spanCursor = 0;

  // Active spans that started on an earlier surviving line and extend across newlines
  interface OpenSpan {
    finding: ResolvedFinding;
    origEnd: number;
    mappedStart: number;
  }
  const openSpans: OpenSpan[] = [];

  // Pending state for consecutive repeat collapse
  let hasPending = false;
  let pendingBody = '';
  let pendingEol = '';
  let pendingLineNumber = 0;
  let pendingCount = 0;
  let pendingSpans: TranslatedSpan[] = [];

  const flushPending = (): void => {
    if (!hasPending) return;

    const lineOutStart = outOffset;

    if (pendingCount >= 2) {
      const suffix = `  [${pendingCount} occurrences]`;
      const suffixStart = lineOutStart + pendingBody.length;
      const suffixEnd = suffixStart + suffix.length;
      repeatHighlights.push({
        start: suffixStart,
        end: suffixEnd,
        kind: 'repeat_count',
      });
      repeatedLinesCollapsed += pendingCount - 1;
      if (affectedLines.length < MAX_AFFECTED_LINES) {
        affectedLines.push({
          sourceId: source.id,
          lineNumber: pendingLineNumber,
          reason: 'repeat_collapsed',
          originalText: truncateLine(pendingBody),
          resultingText: truncateLine(pendingBody + suffix),
        });
      }
      outChunks.push(pendingBody, suffix, pendingEol);
      outOffset += pendingBody.length + suffix.length + pendingEol.length;
    } else {
      outChunks.push(pendingBody, pendingEol);
      outOffset += pendingBody.length + pendingEol.length;
    }

    for (let k = 0; k < pendingSpans.length; k++) {
      const sp = pendingSpans[k]!;
      outSpans.push({
        finding: sp.finding,
        start: lineOutStart + sp.start,
        end: lineOutStart + sp.end,
      });
    }

    hasPending = false;
    pendingBody = '';
    pendingEol = '';
    pendingSpans = [];
    pendingCount = 0;
  };

  let linePos = 0;
  let lineNumber = 0;
  let anyLineChanged = false;

  while (linePos < len) {
    lineNumber++;
    let lfIdx = workingText.indexOf('\n', linePos);
    let contentEnd: number;
    let eol: string;
    let nextLinePos: number;

    if (lfIdx === -1) {
      contentEnd = len;
      eol = '';
      nextLinePos = len;
    } else if (lfIdx > linePos && workingText.charCodeAt(lfIdx - 1) === 0x0d) {
      contentEnd = lfIdx - 1;
      eol = '\r\n';
      nextLinePos = lfIdx + 1;
    } else {
      contentEnd = lfIdx;
      eol = '\n';
      nextLinePos = lfIdx + 1;
    }

    const rawBody = workingText.slice(linePos, contentEnd);
    const tsLen =
      cleanup.filterDebugLines || cleanup.stripTimestamps
        ? matchLeadingTimestampLength(rawBody)
        : 0;

    // Step 2a: Filter debug/trace lines
    if (cleanup.filterDebugLines && isDebugLine(rawBody, tsLen)) {
      anyLineChanged = true;
      flushPending();
      if (affectedLines.length < MAX_AFFECTED_LINES) {
        affectedLines.push({
          sourceId: source.id,
          lineNumber,
          reason: 'debug_filtered',
          originalText: truncateLine(rawBody),
        });
      }
      // Drop any single-line spans starting on this dropped line
      while (spanCursor < workingSpans.length && workingSpans[spanCursor]!.start < nextLinePos) {
        const sp = workingSpans[spanCursor]!;
        // Keep track if span extends into future lines
        if (sp.end > nextLinePos) {
          openSpans.push({
            finding: sp.finding,
            origEnd: sp.end,
            mappedStart: outOffset,
          });
        }
        spanCursor++;
      }
      // Close any open multiline spans that ended on this dropped line
      for (let k = openSpans.length - 1; k >= 0; k--) {
        const osp = openSpans[k]!;
        if (osp.origEnd <= nextLinePos) {
          if (outOffset > osp.mappedStart) {
            outSpans.push({
              finding: osp.finding,
              start: osp.mappedStart,
              end: outOffset,
            });
          }
          openSpans.splice(k, 1);
        }
      }
      linePos = nextLinePos;
      continue;
    }

    // Step 2b: Strip leading timestamps
    let stripLen = 0;
    let body = rawBody;
    if (cleanup.stripTimestamps && tsLen > 0) {
      stripLen = tsLen;
      body = rawBody.slice(stripLen);
      anyLineChanged = true;
      if (affectedLines.length < MAX_AFFECTED_LINES) {
        affectedLines.push({
          sourceId: source.id,
          lineNumber,
          reason: 'timestamp_stripped',
          originalText: truncateLine(rawBody),
          resultingText: truncateLine(body),
        });
      }
    }

    const newBodyOrigStart = linePos + stripLen;

    // Step 3: Consecutive repeat collapse (exact body match, before masking)
    // Only collapse when there are no active multiline spans crossing this line
    // and the line body is non-empty so blank separators aren't annotated.
    if (
      cleanup.collapseRepeats &&
      hasPending &&
      openSpans.length === 0 &&
      body.length > 0 &&
      body === pendingBody
    ) {
      // Check if any span starting on this duplicate line extends past this line
      let crossesOut = false;
      let peek = spanCursor;
      while (peek < workingSpans.length && workingSpans[peek]!.start < nextLinePos) {
        if (workingSpans[peek]!.end > nextLinePos) {
          crossesOut = true;
          break;
        }
        peek++;
      }

      if (!crossesOut) {
        pendingCount++;
        anyLineChanged = true;
        spanCursor = peek;
        linePos = nextLinePos;
        continue;
      }
    }

    // Flush the previously buffered line before starting this new surviving line
    flushPending();

    // Translate open multiline spans that terminate on this line
    for (let k = openSpans.length - 1; k >= 0; k--) {
      const osp = openSpans[k]!;
      if (osp.origEnd <= nextLinePos) {
        let localEnd: number;
        if (osp.origEnd <= newBodyOrigStart) {
          localEnd = 0;
        } else if (osp.origEnd <= contentEnd) {
          localEnd = osp.origEnd - newBodyOrigStart;
        } else {
          localEnd = body.length + (osp.origEnd - contentEnd);
        }
        const mappedEnd = outOffset + localEnd;
        if (mappedEnd > osp.mappedStart) {
          outSpans.push({
            finding: osp.finding,
            start: osp.mappedStart,
            end: mappedEnd,
          });
        }
        openSpans.splice(k, 1);
      }
    }

    // Gather spans starting on this line
    const lineSpans: TranslatedSpan[] = [];
    while (spanCursor < workingSpans.length && workingSpans[spanCursor]!.start < nextLinePos) {
      const sp = workingSpans[spanCursor]!;
      spanCursor++;

      const clampedStart = sp.start < newBodyOrigStart ? newBodyOrigStart : sp.start;
      const localStart =
        clampedStart <= contentEnd
          ? clampedStart - newBodyOrigStart
          : body.length + (clampedStart - contentEnd);

      if (sp.end > nextLinePos) {
        // Multiline span: track until closing line
        openSpans.push({
          finding: sp.finding,
          origEnd: sp.end,
          mappedStart: outOffset + localStart,
        });
      } else {
        const clampedEnd = sp.end < newBodyOrigStart ? newBodyOrigStart : sp.end;
        const localEnd =
          clampedEnd <= contentEnd
            ? clampedEnd - newBodyOrigStart
            : body.length + (clampedEnd - contentEnd);
        if (localEnd > localStart) {
          lineSpans.push({
            finding: sp.finding,
            start: localStart,
            end: localEnd,
          });
        }
      }
    }

    if (cleanup.collapseRepeats && openSpans.length === 0 && body.length > 0) {
      hasPending = true;
      pendingBody = body;
      pendingEol = eol;
      pendingLineNumber = lineNumber;
      pendingCount = 1;
      pendingSpans = lineSpans;
    } else {
      const lineOutStart = outOffset;
      outChunks.push(body, eol);
      outOffset += body.length + eol.length;
      for (let k = 0; k < lineSpans.length; k++) {
        const sp = lineSpans[k]!;
        outSpans.push({
          finding: sp.finding,
          start: lineOutStart + sp.start,
          end: lineOutStart + sp.end,
        });
      }
    }

    linePos = nextLinePos;
  }

  flushPending();

  // Flush any unclosed multiline spans at EOF
  for (let k = 0; k < openSpans.length; k++) {
    const osp = openSpans[k]!;
    if (outOffset > osp.mappedStart) {
      outSpans.push({
        finding: osp.finding,
        start: osp.mappedStart,
        end: outOffset,
      });
    }
  }

  outSpans.sort((a, b) => a.start - b.start || a.end - b.end);

  if (!anyLineChanged) {
    // Preserve exact original string reference when filters/collapse made zero changes
    return {
      text: workingText,
      spans: workingSpans,
      affectedLines,
      repeatedLinesCollapsed: 0,
      repeatHighlights: [],
    };
  }

  return {
    text: outChunks.join(''),
    spans: outSpans,
    affectedLines,
    repeatedLinesCollapsed,
    repeatHighlights,
  };
}
