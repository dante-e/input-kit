/**
 * Decoded views: encoded or nested parts of a text (JSON inside a log line, escaped
 * strings, HTML entities, quoted-printable, percent-encoding) as plain text, with a map
 * back to the original offsets. Every rule and the model run on each view, and a view can
 * hold views of its own, so formats can be nested in any order.
 */

import { parseJsonCst } from '../json-cst.ts';
import {
  composeMappedDecodes,
  decodeBase64Utf8,
  decodeEscapedLiteralWithMap,
  decodeHexUtf8,
  decodeRfc2047Words,
  decodeHtmlEntitiesWithMap,
  decodeQuotedPrintableWithMap,
  decodeUrlWithMap,
  type MappedDecode,
} from './decoding.ts';

/** Layers of nesting that are followed. Each layer costs at most one more scan of the text. */
export const MAX_VIEW_DEPTH = 5;
const MAX_JSON_ISLAND = 1 << 18;
const MAX_URL_LAYERS = 4;
const MAX_HTML_BLOCK = 1 << 16;

export interface TextView extends MappedDecode {
  jsonValid: boolean;
  /** The view is an exact slice of its parent, so a JSON number can get quotes around its label. */
  verbatim: boolean;
  /** The view is the inside of a string, so the name of its field can be outside the view. */
  quoted: boolean;
}

interface Range {
  start: number;
  end: number;
}

const ESCAPE_RE = /\\(?:[nrt"'/\\]|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2})/;
/** A quoted string with its escapes. A quote after a letter is an apostrophe. */
const QUOTED_RE = /(?<!\\)"(?:[^"\\\r\n]|\\[^\r\n])*"|(?<![\\\p{L}\d])b?'(?:[^'\\\r\n]|\\[^\r\n])*'/gu;
const HTML_RE = /&(?:quot|apos|lt|#\d{2,6}|#[xX][0-9a-fA-F]{2,5});/;
const QP_EVIDENCE_RE = /=(?:3D|[C-F][0-9A-F]=(?:\r?\n)?[89AB][0-9A-F])/;
const QP_HEADER_RE = /content-transfer-encoding:[ \t]*quoted-printable/gi;
const URL_EVIDENCE_RE = /%(?:25)*(?:2[0268BCF]|3[AD]|40|7B|0A|[C-F][0-9A-F])/i;

/** Offsets of an unchanged slice. */
function sliceView(text: string, start: number, end: number): MappedDecode {
  const rawOffsets = new Int32Array(end - start + 1);
  for (let i = 0; i < rawOffsets.length; i++) rawOffsets[i] = start + i;
  return { decoded: text.slice(start, end), rawOffsets };
}

/** End of the JSON value that opens at `start`, or -1. Adds the characters it read to `work`. */
function findJsonEnd(text: string, start: number, work: { read: number }): number {
  const limit = Math.min(text.length, start + MAX_JSON_ISLAND);
  let depth = 0;
  let quoted = false;
  let i = start;
  let end = -1;
  for (; i < limit; i++) {
    const ch = text.charCodeAt(i);
    if (quoted) {
      if (ch === 92 /* \ */) i++;
      else if (ch === 34 /* " */) quoted = false;
      else if (ch === 10) break; // A JSON string cannot hold a line break.
    } else if (ch === 34) quoted = true;
    else if (ch === 123 /* { */ || ch === 91 /* [ */) depth++;
    else if (ch === 125 /* } */ || ch === 93 /* ] */) {
      if (--depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  work.read += i - start;
  return end;
}

/** JSON objects and arrays in a text that is not JSON as a whole, such as JSON lines in a log. */
function findJsonIslands(text: string): Range[] {
  const islands: Range[] = [];
  const open = /\{\s{0,64}"|\[\s{0,64}[{"]/g;
  // Openings without an end could each read the rest of the text.
  const work = { read: 0 };
  const maxWork = text.length * 4 + 4096;
  let m: RegExpExecArray | null;
  while (work.read < maxWork && (m = open.exec(text)) !== null) {
    const end = findJsonEnd(text, m.index, work);
    if (end !== -1 && parseJsonCst(text.slice(m.index, end)).valid) {
      islands.push({ start: m.index, end });
      open.lastIndex = end;
    } else {
      open.lastIndex = m.index + 1;
    }
  }
  return islands;
}

/** The parts of the text that no range covers. */
function gapsBetween(length: number, ranges: Range[]): Range[] {
  const gaps: Range[] = [];
  let cursor = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.start > cursor) gaps.push({ start: cursor, end: r.start });
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < length) gaps.push({ start: cursor, end: length });
  return gaps;
}

/** Runs of adjacent lines that match `re`, within the gaps. */
function matchingLines(text: string, gaps: Range[], re: RegExp): Range[] {
  const runs: Range[] = [];
  for (const gap of gaps) {
    let current: Range | undefined;
    let start = gap.start;
    while (start < gap.end) {
      const newline = text.indexOf('\n', start);
      const end = newline === -1 || newline >= gap.end ? gap.end : newline + 1;
      if (re.test(text.slice(start, end))) {
        if (current) current.end = end;
        else runs.push((current = { start, end }));
      } else current = undefined;
      start = end;
    }
  }
  return runs;
}

/** Lines of quoted-printable text, with the lines that a soft break (`=` at the end) joins to them. */
function findQuotedPrintable(text: string, gaps: Range[]): Range[] {
  const ranges: Range[] = [];
  QP_HEADER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = QP_HEADER_RE.exec(text)) !== null) {
    const from = m.index + m[0].length;
    const boundary = text.indexOf('\n--', from);
    const end = boundary === -1 ? text.length : boundary;
    ranges.push({ start: from, end });
    QP_HEADER_RE.lastIndex = Math.max(end, from);
  }
  if (ranges.length > 0) return ranges;
  if (!QP_EVIDENCE_RE.test(text)) return ranges;
  return matchingLines(text, gaps, /=(?:[0-9A-F]{2}|\r?\n$)/);
}

function decodeUrlLayers(text: string, start: number, end: number): MappedDecode | undefined {
  const token = text.slice(start, end);
  const plus = /[\p{L}\d]\+[\p{L}\d]/u.test(token) && token.includes('=');
  let view = decodeUrlWithMap(text, start, end, plus);
  for (let layer = 1; layer < MAX_URL_LAYERS && /%[0-9a-f]{2}/i.test(view.decoded); layer++) {
    const next = decodeUrlWithMap(view.decoded);
    if (next.decoded === view.decoded) break;
    view = composeMappedDecodes(view, next);
  }
  return view.decoded === token ? undefined : view;
}

/** All encoded parts of the text, decoded one layer. `text` itself must not be a JSON document. */
export function findTextViews(text: string): TextView[] {
  if (text.length < 8) return [];
  const views: TextView[] = [];
  const claimed: Range[] = [];
  const add = (range: Range, mapped: MappedDecode, verbatim = false, quoted = false): void => {
    if (mapped.decoded.length < 4) return;
    const first = mapped.decoded.trimStart()[0];
    const jsonValid = verbatim || ((first === '{' || first === '[') && parseJsonCst(mapped.decoded).valid);
    views.push({ ...mapped, jsonValid, verbatim, quoted });
    claimed.push(range);
  };

  if (text.includes('"') && (text.includes('{') || text.includes('['))) {
    for (const r of findJsonIslands(text)) add(r, sliceView(text, r.start, r.end), true);
  }

  const addHtml = (): void => {
    if (!text.includes('&') || !HTML_RE.test(text)) return;
    const gaps = gapsBetween(text.length, claimed);
    // Lines without entities belong to the same table or document.
    const short = gaps.filter((g) => g.end - g.start <= MAX_HTML_BLOCK && HTML_RE.test(text.slice(g.start, g.end)));
    for (const r of [...short, ...matchingLines(text, gaps.filter((g) => g.end - g.start > MAX_HTML_BLOCK), HTML_RE)]) {
      add(r, decodeHtmlEntitiesWithMap(text, r.start, r.end));
    }
  };
  // Entities inside an escaped string are the inner layer. Otherwise they are the outer one.
  const inString = (m: RegExpMatchArray): boolean => ESCAPE_RE.test(m[0]) && HTML_RE.test(m[0]);
  if (!text.includes('&') || !text.includes('\\') || ![...text.matchAll(QUOTED_RE)].some(inString)) addHtml();

  if (text.includes('\\') && ESCAPE_RE.test(text)) {
    for (const gap of gapsBetween(text.length, claimed)) {
      const part = text.slice(gap.start, gap.end);
      if (!ESCAPE_RE.test(part)) continue;
      for (const m of part.matchAll(QUOTED_RE)) {
        if (!ESCAPE_RE.test(m[0])) continue;
        const start = gap.start + m.index + (m[0][0] === 'b' ? 2 : 1);
        const range = { start, end: gap.start + m.index + m[0].length - 1 };
        add(range, decodeEscapedLiteralWithMap(text, range.start, range.end), false, true);
      }
    }
    // Escapes without quotes around them, or in a string that was cut off.
    for (const r of matchingLines(text, gapsBetween(text.length, claimed), ESCAPE_RE)) {
      add(r, decodeEscapedLiteralWithMap(text, r.start, r.end));
    }
  }

  addHtml();

  if (text.includes('=')) {
    for (const r of findQuotedPrintable(text, gapsBetween(text.length, claimed))) {
      const mapped = decodeQuotedPrintableWithMap(text, r.start, r.end);
      if (mapped.decoded !== text.slice(r.start, r.end)) add(r, mapped);
    }
  }

  if (text.includes('%') && URL_EVIDENCE_RE.test(text)) {
    for (const gap of gapsBetween(text.length, claimed)) {
      for (const m of text.slice(gap.start, gap.end).matchAll(/[^\s"<>\\`]+/g)) {
        if (!m[0].includes('%') || !URL_EVIDENCE_RE.test(m[0])) continue;
        const range = { start: gap.start + m.index, end: gap.start + m.index + m[0].length };
        const mapped = decodeUrlLayers(text, range.start, range.end);
        if (mapped) add(range, mapped);
      }
    }
  }
  return views;
}

export interface OpaqueToken extends Range {
  decoded: string;
  /** The claims of a JWT. A rule masks the whole JWT. */
  jwt?: boolean;
}

const BASE64_TOKEN_RE = /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{24,65536}(?:=|%3[Dd]){0,2}(?![A-Za-z0-9+/_-])/g;
/** The next lines of base64 that was wrapped at 60 characters or more, as in a MIME body. */
const WRAPPED_LINES_RE = /(?:\r?\n[A-Za-z0-9+/]{2,76}(?![^=\r\n]))+={0,2}/y;
const HEX_TOKEN_RE = /(?<![A-Za-z0-9])(?:0x)?(?:[0-9a-fA-F]{2}){12,2048}(?![A-Za-z0-9])/g;
const ENCODED_WORDS_RE = /=\?[\w-]{2,20}\?[BbQq]\?[^?\s]{4,512}\?=(?:(?:\r?\n)?[ \t]+=\?[\w-]{2,20}\?[BbQq]\?[^?\s]{4,512}\?=)*/g;

const isPrintable = (text: string): boolean => !/[^\t\n\r\x20-\x7e\u00a0-\uffff]/.test(text);

/** Cheap check of the first three bytes, before the whole token is decoded. */
function startsLikeText(token: string): boolean {
  if (/^(?:H4sI|eJ[wxyz]|eN|eA)/.test(token)) return true;
  const head = atob(token.slice(0, 4).replace(/-/g, '+').replace(/_/g, '/'));
  for (let i = 0; i < head.length; i++) {
    const b = head.charCodeAt(i);
    if (b === 127 || (b < 32 && b !== 9 && b !== 10 && b !== 13)) return false;
  }
  return true;
}

/** Text in base64, hex, gzip or a MIME encoded word. A mask must cover the whole token. */
export function findOpaqueTokens(text: string): OpaqueToken[] {
  const tokens: OpaqueToken[] = [];
  if (text.length < 16) return tokens;
  let wrappedEnd = 0;
  for (const m of text.matchAll(BASE64_TOKEN_RE)) {
    const token = m[0];
    // A line of a block that was read from its first line
    const inBlock = m.index < wrappedEnd;
    if (inBlock && tokens.at(-1)?.end === wrappedEnd) continue;
    // The parts of a JWT belong together, and a word in lower case is a path or a slug.
    const isJwtPart = text[m.index - 1] === '.' || text[m.index + token.length] === '.';
    if (isJwtPart && token.startsWith('eyJ') && text[m.index - 1] === '.') {
      const claims = decodeBase64Utf8(token);
      if (claims) tokens.push({ start: m.index, end: m.index + token.length, decoded: claims, jwt: true });
    }
    if (isJwtPart || !/[A-Z]/.test(token) || !startsLikeText(token)) continue;
    let end = m.index + token.length;
    let decoded: string | null = null;
    if (token.length >= 60 && !inBlock) {
      WRAPPED_LINES_RE.lastIndex = end;
      const more = WRAPPED_LINES_RE.exec(text);
      if (more) {
        wrappedEnd = end + more[0].length;
        decoded = decodeBase64Utf8(token + more[0]);
        if (decoded !== null) end = wrappedEnd;
      }
    }
    decoded ??= decodeBase64Utf8(token);
    if (decoded && isPrintable(decoded)) tokens.push({ start: m.index, end, decoded });
  }
  for (const m of text.matchAll(HEX_TOKEN_RE)) {
    const decoded = decodeHexUtf8(m[0]);
    if (decoded && isPrintable(decoded)) tokens.push({ start: m.index, end: m.index + m[0].length, decoded });
  }
  if (text.includes('=?')) {
    for (const m of text.matchAll(ENCODED_WORDS_RE)) {
      const decoded = decodeRfc2047Words(m[0]);
      if (decoded) tokens.push({ start: m.index, end: m.index + m[0].length, decoded });
    }
  }
  return tokens;
}
