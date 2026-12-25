/**
 * Unified, synchronous, O(n) multi-layer decoding primitives with exact UTF-16 offset source-maps.
 *
 * Every lossless decoder produces a `MappedDecode` where `rawOffsets[i]` is the exact UTF-16
 * start offset in the parent text corresponding to `decoded[i]`, and `rawOffsets[decoded.length]`
 * is the end offset in the parent text. Calling `mapSpan(dStart, dEnd)` maps any inner match
 * cleanly back to the exact raw span in O(1).
 */

import { inflateBase64Bytes } from './inflate.ts';

export interface MappedDecode {
  decoded: string;
  rawOffsets: Int32Array;
}

export function mapSpan(mapped: MappedDecode, dStart: number, dEnd: number): { start: number; end: number } | null {
  if (dStart < 0 || dEnd <= dStart || dEnd > mapped.decoded.length) return null;
  const start = mapped.rawOffsets[dStart]!;
  const end = mapped.rawOffsets[dEnd]!;
  if (end <= start) return null;
  return { start, end };
}

/** Compose two offset maps: `outer` (parent -> mid) and `inner` (mid -> leaf). */
export function composeMappedDecodes(outer: MappedDecode, inner: MappedDecode): MappedDecode {
  const n = inner.decoded.length;
  const composed = new Int32Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const midOff = inner.rawOffsets[i]!;
    composed[i] = outer.rawOffsets[Math.min(midOff, outer.decoded.length)]!;
  }
  return { decoded: inner.decoded, rawOffsets: composed };
}

const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

function hexDigit(ch: number): number {
  if (ch >= 48 && ch <= 57) return ch - 48;
  if (ch >= 65 && ch <= 70) return ch - 55;
  if (ch >= 97 && ch <= 102) return ch - 87;
  return -1;
}

function parseHex4(s: string, pos: number): number {
  if (pos + 4 > s.length) return -1;
  const a = hexDigit(s.charCodeAt(pos));
  const b = hexDigit(s.charCodeAt(pos + 1));
  const c = hexDigit(s.charCodeAt(pos + 2));
  const d = hexDigit(s.charCodeAt(pos + 3));
  if ((a | b | c | d) < 0) return -1;
  return (a << 12) | (b << 8) | (c << 4) | d;
}

function parseHex2(s: string, pos: number): number {
  if (pos + 2 > s.length) return -1;
  const a = hexDigit(s.charCodeAt(pos));
  const b = hexDigit(s.charCodeAt(pos + 1));
  if ((a | b) < 0) return -1;
  return (a << 4) | b;
}

/**
 * Decode backslash escape sequences (`\r`, `\n`, `\t`, `\"`, `\'`, `\\`, `\/`, `\b`, `\f`, `\uXXXX`, `\xXX`)
 * inside `text.slice(rawStart, rawEnd)` with exact UTF-16 offset mapping.
 */
export function decodeEscapedLiteralWithMap(text: string, rawStart: number, rawEnd: number): MappedDecode {
  const len = rawEnd - rawStart;
  const chars: string[] = [];
  const offsets: number[] = [];
  let i = rawStart;

  while (i < rawEnd) {
    if (text.charCodeAt(i) === 92 /* \ */ && i + 1 < rawEnd) {
      const next = text.charCodeAt(i + 1);
      if (next === 110 /* n */) {
        chars.push('\n');
        offsets.push(i);
        i += 2;
        continue;
      }
      if (next === 114 /* r */) {
        chars.push('\r');
        offsets.push(i);
        i += 2;
        continue;
      }
      if (next === 116 /* t */) {
        chars.push('\t');
        offsets.push(i);
        i += 2;
        continue;
      }
      if (next === 34 /* " */ || next === 39 /* ' */ || next === 92 /* \ */ || next === 47 /* / */) {
        chars.push(String.fromCharCode(next));
        offsets.push(i);
        i += 2;
        continue;
      }
      if (next === 98 /* b */) {
        chars.push('\b');
        offsets.push(i);
        i += 2;
        continue;
      }
      if (next === 102 /* f */) {
        chars.push('\f');
        offsets.push(i);
        i += 2;
        continue;
      }
      if (next === 117 /* u */ && i + 5 < rawEnd) {
        const code = parseHex4(text, i + 2);
        if (code >= 0) {
          chars.push(String.fromCharCode(code));
          offsets.push(i);
          i += 6;
          continue;
        }
      }
      if (next === 120 /* x */ && i + 3 < rawEnd) {
        // Collect consecutive \xXX bytes and UTF-8 decode if multi-byte
        const seqStart = i;
        const byteList: number[] = [];
        const byteStarts: number[] = [];
        while (i + 3 < rawEnd && text.charCodeAt(i) === 92 && text.charCodeAt(i + 1) === 120) {
          const b = parseHex2(text, i + 2);
          if (b < 0) break;
          byteList.push(b);
          byteStarts.push(i);
          i += 4;
        }
        if (byteList.length > 0) {
          let decodedStr: string;
          try {
            decodedStr = utf8Fatal.decode(Uint8Array.from(byteList));
          } catch {
            decodedStr = String.fromCharCode(...byteList);
          }
          for (let k = 0; k < decodedStr.length; k++) {
            chars.push(decodedStr[k]!);
            offsets.push(k === 0 ? seqStart : byteStarts[Math.min(k, byteStarts.length - 1)]!);
          }
          continue;
        }
      }
    }
    chars.push(text[i]!);
    offsets.push(i);
    i++;
  }

  offsets.push(rawEnd);
  const rawOffsets = new Int32Array(offsets.length);
  for (let k = 0; k < offsets.length; k++) rawOffsets[k] = offsets[k]!;
  // Fast check: preserve identity allocation cost low
  return { decoded: chars.length === len && chars.join('') === text.slice(rawStart, rawEnd) ? text.slice(rawStart, rawEnd) : chars.join(''), rawOffsets };
}

/** The byte of `=XX`, or -1. Control bytes and small letters are values such as `id=10` and `theme=dark`. */
function qpByte(text: string, pos: number): number {
  const b = /[a-f]/.test(text.slice(pos, pos + 2)) ? -1 : parseHex2(text, pos);
  return b >= 32 || b === 9 || b === 10 || b === 13 ? b : -1;
}

/**
 * Decode MIME Quoted-Printable (`=XX` bytes including UTF-8 multibyte like `=C3=A9`, plus soft line breaks `=\r\n` / `=\n`)
 * with exact UTF-16 offset mapping back to the raw input.
 */
export function decodeQuotedPrintableWithMap(text: string, rawStart = 0, rawEnd = text.length): MappedDecode {
  const chars: string[] = [];
  const offsets: number[] = [];
  let i = rawStart;

  while (i < rawEnd) {
    if (text.charCodeAt(i) === 61 /* = */) {
      // Soft line break: =\r\n or =\n
      if (i + 1 < rawEnd && text.charCodeAt(i + 1) === 10) {
        i += 2;
        continue;
      }
      if (i + 2 < rawEnd && text.charCodeAt(i + 1) === 13 && text.charCodeAt(i + 2) === 10) {
        i += 3;
        continue;
      }
      // Consecutive =XX hex bytes (handle UTF-8 multibyte sequences like =C3=A9 -> é)
      if (i + 2 < rawEnd && qpByte(text, i + 1) >= 0) {
        const seqStart = i;
        const bytes: number[] = [];
        const starts: number[] = [];
        while (i + 2 < rawEnd && text.charCodeAt(i) === 61) {
          const b = qpByte(text, i + 1);
          if (b < 0) break;
          bytes.push(b);
          starts.push(i);
          i += 3;
          // Also bridge soft line break between bytes
          if (i + 1 < rawEnd && text.charCodeAt(i) === 61 && text.charCodeAt(i + 1) === 10) i += 2;
          else if (i + 2 < rawEnd && text.charCodeAt(i) === 61 && text.charCodeAt(i + 1) === 13 && text.charCodeAt(i + 2) === 10) i += 3;
        }
        let str: string;
        try {
          str = utf8Fatal.decode(Uint8Array.from(bytes));
        } catch {
          str = String.fromCharCode(...bytes);
        }
        for (let k = 0; k < str.length; k++) {
          chars.push(str[k]!);
          offsets.push(k === 0 ? seqStart : starts[Math.min(k, starts.length - 1)]!);
        }
        continue;
      }
    }
    chars.push(text[i]!);
    offsets.push(i);
    i++;
  }
  offsets.push(rawEnd);
  return { decoded: chars.join(''), rawOffsets: Int32Array.from(offsets) };
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  quot: '"',
  apos: "'",
  amp: '&',
  lt: '<',
  gt: '>',
  nbsp: ' ',
};

/**
 * Decode HTML named (`&quot;`, `&apos;`, `&amp;`, `&lt;`, `&gt;`) and numeric (`&#112;`, `&#x70;`) entities
 * with exact UTF-16 offset mapping.
 */
export function decodeHtmlEntitiesWithMap(text: string, rawStart = 0, rawEnd = text.length): MappedDecode {
  const chars: string[] = [];
  const offsets: number[] = [];
  let i = rawStart;

  while (i < rawEnd) {
    if (text.charCodeAt(i) === 38 /* & */) {
      const semi = text.indexOf(';', i + 2);
      if (semi !== -1 && semi < rawEnd && semi - i <= 10) {
        const body = text.slice(i + 1, semi);
        let decodedChar: string | null = null;
        if (body.startsWith('#x') || body.startsWith('#X')) {
          const cp = parseInt(body.slice(2), 16);
          if (cp >= 0x20 && cp <= 0x10ffff) decodedChar = String.fromCodePoint(cp);
        } else if (body.startsWith('#')) {
          const cp = parseInt(body.slice(1), 10);
          if (cp >= 0x20 && cp <= 0x10ffff) decodedChar = String.fromCodePoint(cp);
        } else {
          decodedChar = NAMED_HTML_ENTITIES[body.toLowerCase()] ?? null;
        }
        if (decodedChar !== null) {
          for (let k = 0; k < decodedChar.length; k++) {
            chars.push(decodedChar[k]!);
            offsets.push(i);
          }
          i = semi + 1;
          continue;
        }
      }
    }
    chars.push(text[i]!);
    offsets.push(i);
    i++;
  }
  offsets.push(rawEnd);
  return { decoded: chars.join(''), rawOffsets: Int32Array.from(offsets) };
}

/**
 * Decode one layer of percent-encoding (`%XX`, UTF-8 multi-byte aware) with exact UTF-16 offset mapping.
 */
export function decodeUrlWithMap(text: string, rawStart = 0, rawEnd = text.length, plusAsSpace = false): MappedDecode {
  const chars: string[] = [];
  const offsets: number[] = [];
  let i = rawStart;

  while (i < rawEnd) {
    const ch = text.charCodeAt(i);
    if (ch === 37 /* % */ && i + 2 < rawEnd && parseHex2(text, i + 1) >= 0) {
      const seqStart = i;
      const bytes: number[] = [];
      const starts: number[] = [];
      while (i + 2 < rawEnd && text.charCodeAt(i) === 37) {
        const b = parseHex2(text, i + 1);
        if (b < 0) break;
        bytes.push(b);
        starts.push(i);
        i += 3;
      }
      let str: string;
      try {
        str = utf8Fatal.decode(Uint8Array.from(bytes));
      } catch {
        // Fallback: preserve raw %XX if not valid UTF-8
        const rawSlice = text.slice(seqStart, i);
        for (let k = 0; k < rawSlice.length; k++) {
          chars.push(rawSlice[k]!);
          offsets.push(seqStart + k);
        }
        continue;
      }
      for (let k = 0; k < str.length; k++) {
        chars.push(str[k]!);
        offsets.push(k === 0 ? seqStart : starts[Math.min(k, starts.length - 1)]!);
      }
      continue;
    }
    if (plusAsSpace && ch === 43 /* + */) {
      chars.push(' ');
      offsets.push(i);
      i++;
      continue;
    }
    chars.push(text[i]!);
    offsets.push(i);
    i++;
  }
  offsets.push(rawEnd);
  return { decoded: chars.join(''), rawOffsets: Int32Array.from(offsets) };
}

/** Decode Base64 / Base64url (with optional line wraps or `%3D` padding) into raw bytes. */
export function decodeBase64Bytes(token: string): Uint8Array | null {
  try {
    const clean = token.replace(/[\r\n\s]+/g, '').replace(/%3[Dd]/g, '=');
    if (clean.length < 4) return null;
    const std = clean.replace(/-/g, '+').replace(/_/g, '/');
    const rem = std.length % 4;
    if (rem === 1) return null;
    const padded = rem === 0 ? std : std + '='.repeat(4 - rem);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** Decode Base64 / Base64url to UTF-8 text; automatically inflates gzip (`H4sI...`) or zlib (`eJz`/`eJw`) payloads. */
export function decodeBase64Utf8(token: string): string | null {
  const bytes = decodeBase64Bytes(token);
  if (!bytes || bytes.length === 0) return null;
  if (
    (bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08) ||
    (bytes[0] === 0x78 && (bytes[1] === 0x01 || bytes[1] === 0x5e || bytes[1] === 0x9c || bytes[1] === 0xda))
  ) {
    return inflateBase64Bytes(bytes);
  }
  try {
    return utf8Fatal.decode(bytes);
  } catch {
    return null;
  }
}

/** Check whether decoded text is predominantly human-readable/printable UTF-8 (>= 90% printable). */
export function isMostlyPrintableText(s: string): boolean {
  if (s.length === 0) return false;
  let printable = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127)) printable++;
  }
  return printable / s.length >= 0.9;
}

const RFC2047_WORD_RE = /=\?([A-Za-z0-9_-]+)\?([BbQq])\?([^?\s]+)\?=/g;

/**
 * Decode one or more adjacent RFC 2047 encoded words (`=?UTF-8?B?...?=` / `=?UTF-8?Q?...?=`),
 * collapsing folding whitespace between adjacent words per RFC 2047 §6.2.
 */
export function decodeRfc2047Words(raw: string): string | null {
  if (!raw.includes('=?')) return null;
  // Collapse whitespace / escaped newlines between adjacent encoded words
  const collapsed = raw.replace(/\?=(?:[ \t]+|\\r\\n[ \t]*|\\n[ \t]*|\r?\n[ \t]*)=\?/g, '?==?');
  let decoded = '';
  let matched = false;
  let lastIdx = 0;
  RFC2047_WORD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RFC2047_WORD_RE.exec(collapsed)) !== null) {
    if (m.index > lastIdx) decoded += collapsed.slice(lastIdx, m.index);
    matched = true;
    const enc = m[2]!.toUpperCase();
    const payload = m[3]!;
    if (enc === 'B') {
      const part = decodeBase64Utf8(payload);
      if (part === null) return null;
      decoded += part;
    } else {
      // Q-encoding: `_` is space, `=XX` is hex byte
      const qp = payload.replace(/_/g, ' ');
      decoded += decodeQuotedPrintableWithMap(qp).decoded;
    }
    lastIdx = m.index + m[0].length;
  }
  if (!matched) return null;
  if (lastIdx < collapsed.length) decoded += collapsed.slice(lastIdx);
  return decoded.trim() || null;
}

/** Decode a hex-encoded byte string (`0x...` or even-length hex) into printable UTF-8 text, or null. */
export function decodeHexUtf8(hex: string): string | null {
  const clean = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (clean.length < 16 || clean.length % 2 !== 0 || clean.length > 4096) return null;
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    const b = parseHex2(clean, i * 2);
    if (b < 0) return null;
    bytes[i] = b;
  }
  try {
    const decoded = utf8Fatal.decode(bytes);
    return isMostlyPrintableText(decoded) ? decoded : null;
  } catch {
    return null;
  }
}
