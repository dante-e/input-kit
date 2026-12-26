import type { RawFinding } from '../../types.ts';
import { isOrderId } from '../order-ids.ts';
import { isPlaceholderValue, type SearchRegion } from '../shared.ts';
import {
  getKeyFlags,
  keyWords,
  KEY_ID,
  KEY_NAME,
  KEY_OBJECT_PARENT,
  KEY_PERSONAL,
  KEY_SAFE,
  KEY_SECRET,
} from './features.ts';

/** One value the model is asked about: "is this sensitive?" */
export interface Candidate {
  region: SearchRegion;
  /** Offsets inside region.text */
  start: number;
  end: number;
  value: string;
  /** The field name next to the value, or '' when there is none */
  key: string;
  /** The key is a real label, as in user=sam, not just the word before: user sam */
  explicit: boolean;
  /** Raw surrounding text before the value (up to 36 chars, same line / JSON key) */
  leftCtx: string;
  /** Raw surrounding text after the value (up to 28 chars, same line / JSON tail) */
  rightCtx: string;
}

const MIN_LENGTH = 2;
const MAX_LENGTH = 128;
const MAX_KEY_LENGTH = 64;
const QUOTED_AFTER_WORD_RE = /\p{L} ["']$/u;
const LEFT_CTX_LEN = 36;
const RIGHT_CTX_LEN = 28;

/** Ultra-common stopwords & log boilerplate that are never sensitive on their own (no digits). */
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'by', 'from', 'with',
  'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that', 'as', 'if', 'not',
  'no', 'but', 'so', 'do', 'did', 'does', 'has', 'had', 'have', 'can', 'will', 'may',
  'info', 'warn', 'warning', 'error', 'debug', 'trace', 'fatal', 'notice',
  'get', 'post', 'put', 'delete', 'head', 'options', 'patch', 'http', 'https',
  'true', 'false', 'null', 'none', 'undefined', 'ok', 'failed', 'success', 'done',
  'started', 'finished', 'loading', 'stdout', 'stderr',
]);
let MAX_STOP_LEN = 0;
for (const w of STOP_WORDS) if (w.length > MAX_STOP_LEN) MAX_STOP_LEN = w.length;

// ASCII lookup tables for zero-regex tokenization and key scanning.
// TOKEN_CHAR bits: 1 = letter, 2 = digit, 4 = word-sym (_.-), 8 = other token sym (+/~)
const TOKEN_CHAR = new Uint8Array(128);
const IS_TRIM = new Uint8Array(128);
const IS_KEY_CHAR = new Uint8Array(128);
const IS_LETTER = new Uint8Array(128);

for (let c = 65; c <= 90; c++) {
  TOKEN_CHAR[c] = 1;
  IS_KEY_CHAR[c] = 1;
  IS_LETTER[c] = 1;
}
for (let c = 97; c <= 122; c++) {
  TOKEN_CHAR[c] = 1;
  IS_KEY_CHAR[c] = 1;
  IS_LETTER[c] = 1;
}
for (let c = 48; c <= 57; c++) {
  TOKEN_CHAR[c] = 2;
  IS_KEY_CHAR[c] = 1;
}
for (const c of [95, 46, 45]) {
  TOKEN_CHAR[c] = 4;
  IS_KEY_CHAR[c] = 1;
}
for (const c of [43, 47, 126]) TOKEN_CHAR[c] = 8;
for (const c of [46, 45, 47, 126, 43]) IS_TRIM[c] = 1;

// The sticky patterns start exactly at the current UTF-16 offset. Keep accents,
// combining marks and internal name separators without normalizing the input.
const LETTER_START = /\p{L}[\p{L}\p{M}]*/uy;
const LETTER_CONTINUATION = /[·・’]?[\p{L}\p{M}]+/uy;

/** The class name in `customer: CustomerData{uid=...}`. Before other brackets it needs a usual ending. */
const CLASS_NAME_RE = /(?:^|\.)[A-Z]+[a-z][A-Za-z]*$/;
const CLASS_SUFFIX_RE = /[a-z](?:Data|DTO|Dto|Model|Entity|Impl|Bean|Record|Request|Response)$/;

function isClassName(text: string, end: number, value: string): boolean {
  const next = text.charAt(end);
  if (next !== '{' && !/^(?: ?\(|\[|@)/.test(text.slice(end, end + 2))) return false;
  return CLASS_NAME_RE.test(value) && (next === '{' || CLASS_SUFFIX_RE.test(value));
}

/** Software in a user agent: okhttp/4.12.0 or ua=okhttp-4.12.0 */
const PRODUCT_VERSION_RE = /^[A-Za-z][\w.-]*\/\d+(?:\.\d+)+$/;
const HYPHEN_VERSION_RE = /^[A-Za-z][A-Za-z0-9_]*-\d+(?:\.\d+)+$/;
const UA_KEY_RE = /^(?:ua|agent|user[_-]?agent|client)$/i;
const K8S_POD_KEY_RE = /^(?:pod|pod[_-]?name|deployment|replicaset)$/i;
const K8S_POD_VALUE_RE = /^[a-z][a-z0-9-]+-[0-9a-f]{8,10}-[a-z0-9]{5}$/;
const UNIT_SUFFIX_RE = /^(?:B|kB|KB|MB|GB|TB|ms|us|ns|rps|qps|fps|px|em|rem|Hz)$/;
const METRIC_VALUE_RE = /^\d+(?:\.\d+)?(?:B|K|kB|KB|MB|GB|TB|Ki|Mi|Gi|Ti|ms|us|ns|s|m|rps|qps|fps|px|Hz|%)$/;
const AWS_RESOURCE_ID_RE = /^(?:sg|ami|subnet|vpc|vol|eni|rtb|igw|nat|acl|eipalloc|tgw|vpce|i)-[0-9a-f]{8,17}$/;
const CARD_LAST4_KEY_RE = /^(?:card[_-]?)?last4$/i;
const BENIGN_IMAGE_B64_RE = /^(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)/;
const HTTP_WEEKDAY_RE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/;
const STREET_ABBR_RE = /^(?:St|Ave|Rd|Blvd|Dr|Ln|Ct|Pl|Way|Ste|Apt)$/;
const EXP_DATE_KEY_RE = /^(?:exp[_-]?(?:month|year)|card[_-]?exp)$/i;
const K8S_REF_BEFORE_RE = /(?:secretKeyRef|imagePullSecrets|configMapKeyRef)\s*:\s*(?:\r?\n[ \t]*(?:-[ \t]*)?)?name\s*:\s*["']?$/i;
const STRIPE_PUBLISHABLE_RE = /^pk_(?:live|test)_[0-9A-Za-z]{16,}$/;
const EXISTING_SECRET_KEY_RE = /^(?:existing[_-]?secret|secret[_-]?(?:name|ref|arn)|password[_-]?(?:key|policy))$/i;
const POLICY_HEADER_KEY_RE = /^(?:referrer-policy|content-security-policy|etag|if-none-match)$/i;
const TLS_CIPHER_OR_PROTO_RE = /^(?:(?:TLS|SSL)v\d(?:\.\d)?|(?:ECDHE|DHE|AES|CHACHA20|TLS)_[A-Z0-9_]+|(?:ECDHE|DHE)-[A-Z0-9-]+)$/i;
const HTTP_POLICY_DIRECTIVE_RE = /^(?:default-src|script-src|style-src|img-src|connect-src|font-src|frame-src|frame-ancestors|strict-origin-when-cross-origin|no-referrer|same-origin|origin-when-cross-origin)$/i;
const AUTH_SCHEME_WORD_RE = /^(?:Bearer|Basic|Digest)$/;
const ICD10_CODE_RE = /^[A-TV-Z]\d{2}(?:\.\d{1,4})?$/;
const ICD_KEY_RE = /^(?:icd\d*|dx|(?:primary|secondary)?diagnosis)$/i;
/** What happened to a secret, not the secret itself: `Session hijacking alert`, `token expired` */
const ACTION_WORD_RE = /^[a-z]{3,}(?:ing|ed)$/;
const JSON_PARENT_NAME_RE = /"([A-Za-z_][\w-]{1,40})"\s*:\s*(?:\[\s*)?\{[^{}]{0,80}"name"\s*:\s*"[^"\r\n]{0,48}$/;
const SQL_INSERT_COLS_RE = /\bINTO\s+[`"\w.]+\s*\(([^()]{1,300})\)\s*VALUES\s*\(/i;
const ACCESS_LOG_PREFIX_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]{3,39}) - $/;

function isUnicodeKeyChar(ch: number): boolean {
  if (ch < 128) return IS_KEY_CHAR[ch] === 1;
  if (ch >= 0x2000 && ch <= 0x206f) return false;
  if (ch >= 0x3000 && ch <= 0x303f) return false;
  if (ch >= 0xfe30 && ch <= 0xfe6f) return false;
  if (ch >= 0xff00 && ch <= 0xff0f) return false;
  return ch >= 0xc0;
}

function isHexCharCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
}

/** True for URL-encoded base64/signature characters (%2B, %2F, %3D) inside a token. */
function isEncodedSignatureByte(text: string, pos: number, len: number): boolean {
  if (pos + 2 >= len || text.charCodeAt(pos) !== 37) return false;
  const a = text.charCodeAt(pos + 1);
  const b = text.charCodeAt(pos + 2);
  if (!isHexCharCode(a) || !isHexCharCode(b)) return false;
  const hi = a | 32;
  const lo = b | 32;
  return (hi === 50 && (lo === 98 || lo === 102)) || (hi === 51 && lo === 100);
}

/**
 * JSON inside JSON inside a log line gains backslashes at each level: \\\"name\\\". The model
 * learned from one level, so show it that. Read further to make up for the removed characters.
 */
const DEEP_ESCAPE_RE = /\\{2,}(?=["'])/g;
const DEEP_ESCAPE_REACH = 4;

/** Step back over one quote, including an escaped one from JSON inside a string. */
function skipQuote(text: string, i: number): number {
  if (i < 0) return i;
  const ch = text.charCodeAt(i);
  if (ch !== 34 && ch !== 39 && ch !== 96) return i;
  i--;
  while (i >= 0 && text.charCodeAt(i) === 92) i--;
  return i;
}

// Module-level scratch for findKeyBefore to avoid per-token object allocation.
let kbStart = 0;
let kbEnd = 0;
let kbExplicit = false;

/**
 * Read backwards from a value to find its key: `key=`, `key: `, `"key": "`,
 * `[key] => `, `<TagName>`, or Postgres `Key (username)=(val)`. Without one,
 * use the word before it, as in `member 4410 signed in`.
 */
function findKeyBefore(text: string, start: number, lineStart: number): void {
  // XML element: <FirstName>Amira</FirstName> or <ns:MemberId>...</ns:MemberId>
  if (start > lineStart && text.charCodeAt(start - 1) === 62 /* > */) {
    let lt = start - 2;
    const minLt = Math.max(lineStart, start - 120);
    while (lt >= minLt && text.charCodeAt(lt) !== 60 /* < */ && text.charCodeAt(lt) !== 62) lt--;
    if (lt >= minLt && text.charCodeAt(lt) === 60 && lt + 1 < start - 1 && text.charCodeAt(lt + 1) !== 47) {
      let ns = lt + 1;
      let te = ns;
      while (te < start - 1) {
        const c = text.charCodeAt(te);
        if (c === 32 || c === 9 || c === 47 || c === 62) break;
        if (c === 58 /* : */) ns = te + 1;
        te++;
      }
      if (te > ns && te - ns <= MAX_KEY_LENGTH) {
        kbStart = ns;
        kbEnd = te;
        kbExplicit = true;
        return;
      }
    }
  }

  let i = skipQuote(text, start - 1);
  // PostgreSQL detail: `Key (username)=(leilah)`
  if (i >= lineStart + 2 && text.charCodeAt(i) === 40 /* ( */ && text.charCodeAt(i - 1) === 61 /* = */ && text.charCodeAt(i - 2) === 41 /* ) */) {
    let kEnd = i - 2;
    let kStart = kEnd - 1;
    const minK = Math.max(lineStart, kEnd - MAX_KEY_LENGTH);
    while (kStart >= minK && isUnicodeKeyChar(text.charCodeAt(kStart))) kStart--;
    kStart++;
    if (kStart < kEnd && kStart > lineStart && text.charCodeAt(kStart - 1) === 40 /* ( */) {
      kbStart = kStart;
      kbEnd = kEnd;
      kbExplicit = true;
      return;
    }
  }

  const spaced = i >= 0 && text.charCodeAt(i) === 32;
  while (i >= 0 && text.charCodeAt(i) === 32) i--;
  if (i >= 1 && text.charCodeAt(i) === 62 && text.charCodeAt(i - 1) === 61) i--;
  const sepCh = i >= 0 ? text.charCodeAt(i) : -1;
  const separated = sepCh === 61 || sepCh === 58;
  if (separated) {
    i--;
    while (i >= 0 && text.charCodeAt(i) === 32) i--;
    if (i >= 0 && text.charCodeAt(i) === 93) i--;
    i = skipQuote(text, i);
  } else if (!spaced) {
    kbStart = 0;
    kbEnd = 0;
    kbExplicit = false;
    return;
  }
  const end = i + 1;
  const minI = end - MAX_KEY_LENGTH;
  let allLetters = true;
  while (i >= 0 && i >= minI) {
    const ch = text.charCodeAt(i);
    if (!isUnicodeKeyChar(ch)) break;
    if (ch < 128 && IS_LETTER[ch] === 0) allLetters = false;
    i--;
  }
  const ks = i + 1;
  if (separated) {
    kbStart = ks;
    kbEnd = end;
    kbExplicit = true;
    return;
  }
  // The end of a path is not a label: GET /orders 406
  if (ks < end && allLetters && (i < 0 || text.charCodeAt(i) !== 47)) {
    kbStart = ks;
    kbEnd = end;
    kbExplicit = false;
    return;
  }
  kbStart = 0;
  kbEnd = 0;
  kbExplicit = false;
}

/** Resolve column/user context for SQL INSERT VALUES(...) and access logs when no inline key exists. */
function findStructuredKey(text: string, lineStart: number, start: number, end: number): string {
  // Apache/Nginx access log: `203.0.113.9 - leila.haddad [25/Dec/...`
  if (
    start - lineStart >= 10 &&
    start - lineStart <= 60 &&
    end + 1 < text.length &&
    text.charCodeAt(end) === 32 &&
    text.charCodeAt(end + 1) === 91 /* [ */ &&
    ACCESS_LOG_PREFIX_RE.test(text.slice(lineStart, start))
  ) {
    return 'user';
  }
  // SQL `INSERT INTO tbl (col1, col2, col3) VALUES ('v1', 'v2', 'v3')` (bounded lookback for O(n) on huge single lines)
  const prefix = text.slice(Math.max(lineStart, start - 512), start);
  const m = SQL_INSERT_COLS_RE.exec(prefix);
  if (m) {
    const cols = m[1]!.split(',').map((c) => c.trim().replace(/^[`"]|[`"]$/g, ''));
    const afterValues = prefix.slice(m.index + m[0].length);
    if (!afterValues.includes(')')) {
      let commas = 0;
      for (let i = 0; i < afterValues.length; i++) {
        if (afterValues.charCodeAt(i) === 44 /* , */) commas++;
      }
      if (commas < cols.length && cols[commas]) return cols[commas]!;
    }
  }
  return '';
}

function resolveNameWithParent(parent: string): string {
  const qualified = `${parent}_name`;
  if ((getKeyFlags(qualified) & KEY_NAME) !== 0) return qualified;
  if ((getKeyFlags(parent) & KEY_OBJECT_PARENT) !== 0) return parent;
  // Preserve unknown parent so the model/review band sees it instead of bare `name`.
  return qualified;
}

/** A short JSON value with no labels of its own, such as "Maria Lopez", belongs to its JSON key. */
function isPlainLeaf(leaf: SearchRegion['leaf'], text: string): boolean {
  if (leaf === undefined || text.length > 64) return false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 61 || ch === 58) return false;
  }
  return true;
}

// Normalize spelling for personal fields (familyName, family_name). For
// nested name values, preserve parent context (customer_name, product, widget_name).
function modelField(leaf: SearchRegion['leaf'], text: string): string {
  if (!leaf?.keyName) return '';
  const { keyName: key, parentKey: parent } = leaf;
  if (/name$/i.test(key) && (getKeyFlags(key) & KEY_NAME) !== 0) return keyWords(key).join('_');
  if (!parent || parent.length > MAX_KEY_LENGTH || !/^name$/i.test(key) || text.length > 64) return key;
  if (!/^[\p{L}\p{M}\d .,'’·・_-]+$/u.test(text)) return key;
  return resolveNameWithParent(parent);
}

function regionKey(sourceId: string, target: string, rawStart: number | undefined): string {
  return `${sourceId}|${target}|${rawStart ?? -1}`;
}

const SPAN_SHIFT = 0x4000000;

interface SortedSpans {
  starts: Int32Array;
  ends: Int32Array;
}

function buildCoveredMap(findings: RawFinding[]): Map<string, SortedSpans> {
  const raw = new Map<string, number[]>();
  let lastSourceId = '';
  let lastTarget = '';
  let lastRawStart: number | undefined = -2;
  let lastList: number[] | undefined;

  for (let i = 0; i < findings.length; i++) {
    const f = findings[i]!;
    const rawStart = f.jsonInfo?.rawStart;
    let list: number[] | undefined;
    if (f.sourceId === lastSourceId && f.target === lastTarget && rawStart === lastRawStart) {
      list = lastList;
    } else {
      const key = regionKey(f.sourceId, f.target, rawStart);
      list = raw.get(key);
      if (!list) {
        list = [];
        raw.set(key, list);
      }
      lastSourceId = f.sourceId;
      lastTarget = f.target;
      lastRawStart = rawStart;
      lastList = list;
    }
    const s = f.jsonInfo ? (f.jsonInfo.innerStart ?? 0) : f.start;
    const e = f.jsonInfo ? (f.jsonInfo.innerEnd ?? f.jsonInfo.decodedValue.length) : f.end;
    list!.push(s * SPAN_SHIFT + e);
  }

  const out = new Map<string, SortedSpans>();
  for (const [key, list] of raw) {
    const packed = Float64Array.from(list);
    if (packed.length > 1) packed.sort();
    const n = packed.length;
    const starts = new Int32Array(n);
    const ends = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const p = packed[i]!;
      const s = Math.floor(p / SPAN_SHIFT);
      starts[i] = s;
      ends[i] = p - s * SPAN_SHIFT;
    }
    out.set(key, { starts, ends });
  }
  return out;
}

export type CandidateVisitor = (
  region: SearchRegion,
  start: number,
  end: number,
  value: string,
  key: string,
  keyFlags: number,
  explicit: boolean,
  lText: string,
  lStart: number,
  lEnd: number,
  rText: string,
  rStart: number,
  rEnd: number,
) => void;

function emitSpan(
  region: SearchRegion,
  text: string,
  len: number,
  leaf: SearchRegion['leaf'],
  plainLeaf: boolean,
  leafKey: string,
  leafKeyFlags: number,
  leafLeftPrefix: string,
  start: number,
  end: number,
  hasDigit: boolean,
  hasUnicode: boolean,
  hasPathKey: boolean,
  pathKeyStart: number,
  pathKeyEnd: number,
  lineStart: number,
  lineEnd: number,
  deepEscapes: boolean,
  visit: CandidateVisitor,
): void {
  const vlen = end - start;
  // A family name can be a single character; 1-2 digit explicit IDs are checked after key resolution.
  if (vlen > MAX_LENGTH || (vlen < MIN_LENGTH && !hasUnicode && !hasDigit)) return;
  const isJson = leaf !== undefined;
  const wholeLeaf = isJson && vlen === len;
  // A number can only be replaced as a whole, never in part.
  if (leaf?.type === 'number' && !wholeLeaf) return;
  // Skip URL schemes like http://
  if (
    end + 2 < len &&
    text.charCodeAt(end) === 58 &&
    text.charCodeAt(end + 1) === 47 &&
    text.charCodeAt(end + 2) === 47
  ) {
    return;
  }

  // Skip obvious field keys and XML tag names in non-JSON text: `key=`, `"key":`, `[key] =>`, `<TagName>`, `</ns:TagName>`
  if (!isJson) {
    // Skip HTML entities (`&quot;`, `&apos;`, `&amp;`, `&lt;`, `&gt;`)
    if (start > lineStart && text.charCodeAt(start - 1) === 38 /* & */ && end < len && text.charCodeAt(end) === 59 /* ; */) {
      return;
    }
    // Skip XML open/close tag names: `<BldgNb>`, `</TxDtls>`, `<saml:Subject>`, `</wsse:Nonce>`
    if (end < len) {
      const nextCh = text.charCodeAt(end);
      if (nextCh === 62 /* > */ || nextCh === 32 || nextCh === 47 /* / */ || nextCh === 58 /* : */) {
        if (
          (start > lineStart && text.charCodeAt(start - 1) === 60 /* < */) ||
          (start > lineStart + 1 && text.charCodeAt(start - 1) === 47 /* / */ && text.charCodeAt(start - 2) === 60 /* < */) ||
          (start > lineStart + 2 &&
            text.charCodeAt(start - 1) === 58 /* : */ &&
            /<\/?[A-Za-z][\w.-]{0,31}:$/.test(text.slice(Math.max(lineStart, start - 36), start)))
        ) {
          return;
        }
      }
      if (nextCh === 61 && (end + 1 >= len || text.charCodeAt(end + 1) !== 61)) return;
      // A word right before the quotes means that they hold a value: `user "mval": password mismatch`
      if ((nextCh === 34 || nextCh === 39) && end + 1 < len && text.charCodeAt(end + 1) === 58 && !QUOTED_AFTER_WORD_RE.test(text.slice(Math.max(lineStart, start - 4), start))) return;
      if (
        nextCh === 93 &&
        end + 3 < len &&
        text.charCodeAt(end + 1) === 32 &&
        text.charCodeAt(end + 2) === 61 &&
        text.charCodeAt(end + 3) === 62
      ) {
        return;
      }
    }
  }

  // Skip template variables and redaction placeholders: ${API_KEY}, {{SECRET}}, [FILTERED], (sensitive value)
  if (
    start >= 2 &&
    end < len &&
    text.charCodeAt(start - 1) === 123 /* { */ &&
    text.charCodeAt(end) === 125 /* } */ &&
    (text.charCodeAt(start - 2) === 36 /* $ */ || text.charCodeAt(start - 2) === 123 /* { */)
  ) {
    return;
  }
  if (
    start >= 1 &&
    end < len &&
    ((text.charCodeAt(start - 1) === 91 /* [ */ && text.charCodeAt(end) === 93 /* ] */) ||
      (text.charCodeAt(start - 1) === 40 /* ( */ && text.charCodeAt(end) === 41 /* ) */))
  ) {
    const wrapped = text.slice(start - 1, end + 1);
    if (isPlaceholderValue(wrapped)) return;
  }
  // Skip `(sensitive value)` placeholder tokens and `pam_unix(passwd:chauthtok)` PAM module tags
  if (
    start >= 1 &&
    text.charCodeAt(start - 1) === 40 &&
    /^\(sensitive(?: value)?\)/i.test(text.slice(start - 1, start + 20))
  ) {
    return;
  }
  if (
    end < len &&
    text.charCodeAt(end) === 41 &&
    /\(sensitive value\)$/i.test(text.slice(Math.max(lineStart, end - 20), end + 1))
  ) {
    return;
  }
  if (
    end < len &&
    text.charCodeAt(end) === 41 &&
    /pam_\w+\([A-Za-z0-9_]+:[A-Za-z0-9_]+\)$/.test(text.slice(Math.max(lineStart, start - 32), end + 1))
  ) {
    return;
  }

  const value = text.slice(start, end);
  if (isPlaceholderValue(value)) return;
  if (!hasDigit && vlen <= MAX_STOP_LEN && STOP_WORDS.has(value.toLowerCase())) return;
  // Skip CLI short flags (`-u`, `-p`, `-a`), SQL bind params (`$1`, `$5`), bare metric units (`kB`, `MB`),
  // numeric measurements (`142.3MB`), image base64 magic prefixes, and percent-encoded URL fragments (`%2Fcb`).
  if (vlen === 2 && value.charCodeAt(0) === 45 /* - */ && IS_LETTER[value.charCodeAt(1)!] === 1) return;
  if (start > lineStart && text.charCodeAt(start - 1) === 36 /* $ */ && /^\d+$/.test(value)) return;
  if (start > lineStart && text.charCodeAt(start - 1) === 37 /* % */ && /^(?:25){0,3}2[Ff]/.test(value)) return;
  if (BENIGN_IMAGE_B64_RE.test(value)) return;
  if (STRIPE_PUBLISHABLE_RE.test(value)) return;
  if (AWS_RESOURCE_ID_RE.test(value)) return;
  if (AUTH_SCHEME_WORD_RE.test(value)) return;
  if (TLS_CIPHER_OR_PROTO_RE.test(value) || HTTP_POLICY_DIRECTIVE_RE.test(value)) return;
  if (value.startsWith('process.env.') || value.startsWith('os.environ')) return;
  if (/^(?:var|local|data|module|random_password|aws_secretsmanager_secret_version|azurerm_key_vault_secret|google_secret_manager_secret_version)\.[A-Za-z0-9_.\[\]]+$/.test(value)) {
    return;
  }
  // Skip go.sum `h1:<base64>` module checksums and HTTP weak ETag `W/"..."`
  if (start >= lineStart + 3 && text.slice(start - 3, start) === 'h1:') return;
  if (start >= lineStart + 3 && text.slice(start - 3, start) === 'W/"') return;
  // Skip `WWW-Authenticate:` challenge header tokens (`realm="Admin Area"`)
  if (/\bWWW-Authenticate:/i.test(text.slice(Math.max(lineStart, start - 96), start))) return;
  // Skip invalid-prefix UK NINO 2-letter prefixes (`BG 12 34 56 A`)
  if (vlen === 2 && /^(?:BG|GB|NK|KN|TN|NT|ZZ)$/.test(value) && /^ \d{2} \d{2} \d{2}\b/.test(text.slice(end, end + 10))) {
    return;
  }
  // Skip AWS ARN resource paths (`arn:aws:secretsmanager:...:secret:prod/db-AbCdEf`, `arn:aws:iam::123456789012:...`)
  if (
    (value === 'arn' && text.startsWith(':aws', end)) ||
    /\barn:aws(?:-[a-z]+)?:[^\s"'`]*$/.test(text.slice(Math.max(lineStart, start - 96), start))
  ) {
    return;
  }
  // Skip JDBC/URL `:port/service` tokens like `:1521/PRODDB`
  if (start > lineStart && text.charCodeAt(start - 1) === 58 /* : */ && /^\d{2,5}\/[A-Za-z0-9_.-]+$/.test(value)) {
    return;
  }
  // Skip SSH public keys (`ssh-ed25519 AAAA...`, `ssh-rsa AAAA...`, `ecdsa-sha2-nistp256 AAAA...`)
  if (
    /^(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp\d+)$/.test(value) ||
    (value.startsWith('AAAA') &&
      /(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp\d+)[ \t]+$/.test(text.slice(Math.max(lineStart, start - 32), start)))
  ) {
    return;
  }
  // Skip MySQL `for key 'users.email'` index name references
  if (
    value.includes('.') &&
    /\bfor\s+key\s+['"]$/i.test(text.slice(Math.max(lineStart, start - 16), start))
  ) {
    return;
  }
  // Skip HTTP `Content-Type: multipart/form-data; boundary=...` and `Expires=Wed, 21 Oct...`
  if (
    HTTP_WEEKDAY_RE.test(value) &&
    text.charCodeAt(end) === 44 /* , */ &&
    /\bExpires=$/i.test(text.slice(Math.max(lineStart, start - 12), start))
  ) {
    return;
  }
  if (/\bboundary=$/i.test(text.slice(Math.max(lineStart, start - 12), start))) return;
  // Skip K8s Secret/ConfigMap reference names (`secretKeyRef:\n  name: prod-db`, `imagePullSecrets:\n  - name: regcred`)
  if (K8S_REF_BEFORE_RE.test(text.slice(Math.max(0, start - 64), start))) return;
  // Skip `kubectl describe secret` byte counts (`1679 bytes`)
  if (
    hasDigit &&
    /^\d+$/.test(value) &&
    /^[ \t]+(?:bytes?|bits?|KB|kB|MB|GB)\b/i.test(text.slice(end, Math.min(lineEnd, end + 16)))
  ) {
    return;
  }
  // Skip SQL table aliases immediately after `FROM tbl alias` or `JOIN tbl alias`
  if (
    /^[a-z]\d+_\d+$/.test(value) &&
    /\b(?:FROM|JOIN)[ \t]+[`"\w.]+[ \t]+$/i.test(text.slice(Math.max(lineStart, start - 48), start))
  ) {
    return;
  }

  let key: string;
  let keyFlags: number;
  let explicit: boolean;
  let syntheticLeftPrefix = '';
  if (hasPathKey) {
    key = text.slice(pathKeyStart, pathKeyEnd);
    keyFlags = getKeyFlags(key);
    explicit = true;
  } else if (wholeLeaf || plainLeaf) {
    key = leafKey;
    keyFlags = leafKeyFlags;
    explicit = true;
  } else {
    findKeyBefore(text, start, lineStart);
    explicit = kbExplicit;
    if (kbStart < kbEnd) {
      key = text.slice(kbStart, kbEnd);
      keyFlags = getKeyFlags(key);
    } else {
      const structured = findStructuredKey(text, lineStart, start, end);
      if (structured) {
        key = structured;
        keyFlags = getKeyFlags(key);
        explicit = true;
        syntheticLeftPrefix = `${key}=`;
      } else {
        key = '';
        keyFlags = 0;
      }
    }
    // JSONL and embedded JSON: preserve parent object context for `"parent":{"name":"..."}` (all words in value)
    if (!isJson) {
      const parentMatch = JSON_PARENT_NAME_RE.exec(text.slice(Math.max(lineStart, start - 140), start));
      if (parentMatch?.[1]) {
        key = resolveNameWithParent(parentMatch[1]);
        keyFlags = getKeyFlags(key);
        explicit = true;
        syntheticLeftPrefix = `"${key}": "`;
      }
    }
  }

  if (hasDigit && isOrderId(region, start, end, explicit ? key : '')) return;

  // 1-2 digit numbers (e.g. TIMEOUT=30, retries=12) are harmless unless under an explicit non-safe ID or card-expiry key.
  if (hasDigit && vlen < 3) {
    const isExplicitId = explicit && (keyFlags & KEY_ID) !== 0 && (keyFlags & KEY_SAFE) === 0;
    const isExplicitExp = explicit && EXP_DATE_KEY_RE.test(key);
    if (!isExplicitId && !isExplicitExp) return;
  }

  // Skip Helm/K8s secret reference metadata keys (`existingSecret`, `secretName`, `secret_arn`, `passwordKey`),
  // policy/ETag headers, card last4 digits, and ICD-10 diagnosis codes (`J18.9`, `Z79.4`).
  if (explicit && (EXISTING_SECRET_KEY_RE.test(key) || POLICY_HEADER_KEY_RE.test(key) || CARD_LAST4_KEY_RE.test(key))) return;
  if (ICD_KEY_RE.test(key) && ICD10_CODE_RE.test(value)) return;
  // Skip prose label words like "Number" in `ABA Routing Number 121000358`
  if (!explicit && /^(?:Number|Code|Header|Scheme)$/i.test(value)) return;
  // Skip metric units (`kB`, `142.3MB`) and unlabelled street abbreviations (`St`, `Ave`) outside secret/address keys.
  if ((keyFlags & KEY_SECRET) === 0) {
    if (UNIT_SUFFIX_RE.test(value) || METRIC_VALUE_RE.test(value)) return;
    if (!explicit && STREET_ABBR_RE.test(value)) return;
  }
  // Skip Azure SAS permission flag tokens (`&sp=rwdlacupiytfx`)
  if (explicit && key === 'sp' && /^[rwdlacupiytfx]{3,15}$/.test(value)) return;

  if (!hasDigit && (keyFlags & KEY_SECRET) === 0 && isClassName(text, end, value)) return;
  if (
    hasDigit &&
    (keyFlags & KEY_SECRET) === 0 &&
    ((value.includes('/') && PRODUCT_VERSION_RE.test(value)) ||
      (UA_KEY_RE.test(key) && HYPHEN_VERSION_RE.test(value)) ||
      (K8S_POD_KEY_RE.test(key) && K8S_POD_VALUE_RE.test(value)))
  ) {
    return;
  }
  if (!explicit && (keyFlags & KEY_SECRET) !== 0 && ACTION_WORD_RE.test(value)) return;

  // The model has little evidence for unlabelled non-ASCII prose. Require
  // context for these words so ordinary translated messages stay readable.
  if (hasUnicode && !hasDigit) {
    const relevant =
      (keyFlags & (KEY_NAME | KEY_SECRET | KEY_PERSONAL)) !== 0 ||
      ((keyFlags & KEY_ID) !== 0 && (keyFlags & KEY_SAFE) === 0) ||
      ((keyFlags & KEY_OBJECT_PARENT) === 0 && key.toLowerCase().endsWith('name'));
    if (!relevant) return;
  }

  if (deepEscapes) {
    const from = Math.max(isJson ? 0 : lineStart, start - LEFT_CTX_LEN * DEEP_ESCAPE_REACH);
    const to = Math.min(isJson ? len : lineEnd, end + RIGHT_CTX_LEN * DEEP_ESCAPE_REACH);
    const left = (isJson ? leafLeftPrefix : '') + text.slice(from, start).replace(DEEP_ESCAPE_RE, '\\');
    const right = text.slice(end, to).replace(DEEP_ESCAPE_RE, '\\') + (isJson ? '",' : '');
    visit(
      region, start, end, value, key, keyFlags, explicit,
      left, Math.max(0, left.length - LEFT_CTX_LEN), left.length,
      right, 0, Math.min(right.length, RIGHT_CTX_LEN),
    );
  } else if (isJson) {
    const innerL = start > 0 ? text.slice(start > 20 ? start - 20 : 0, start) : '';
    const fullL = innerL.length > 0 ? leafLeftPrefix + innerL : leafLeftPrefix;
    const lStart = fullL.length > LEFT_CTX_LEN ? fullL.length - LEFT_CTX_LEN : 0;
    const innerR = end < len ? text.slice(end, end + 20 < len ? end + 20 : len) : '';
    const fullR = innerR + '",';
    const rEnd = fullR.length > RIGHT_CTX_LEN ? RIGHT_CTX_LEN : fullR.length;
    visit(region, start, end, value, key, keyFlags, explicit, fullL, lStart, fullL.length, fullR, 0, rEnd);
  } else if (syntheticLeftPrefix) {
    const re = end + RIGHT_CTX_LEN < lineEnd ? end + RIGHT_CTX_LEN : lineEnd;
    visit(
      region, start, end, value, key, keyFlags, explicit,
      syntheticLeftPrefix, 0, syntheticLeftPrefix.length,
      text, end, re,
    );
  } else {
    const ls = start - LEFT_CTX_LEN > lineStart ? start - LEFT_CTX_LEN : lineStart;
    const re = end + RIGHT_CTX_LEN < lineEnd ? end + RIGHT_CTX_LEN : lineEnd;
    visit(region, start, end, value, key, keyFlags, explicit, text, ls, start, text, end, re);
  }
}

/**
 * Stream uncovered tokens and context windows. ASCII stays on the table lookup path.
 */
export function forEachCandidate(
  regions: SearchRegion[],
  findings: RawFinding[],
  visit: CandidateVisitor,
): void {
  const covered = findings.length > 0 ? buildCoveredMap(findings) : null;

  for (let r = 0; r < regions.length; r++) {
    const region = regions[r]!;
    const { text, leaf } = region;
    if (leaf?.type === 'boolean') continue;
    const len = text.length;
    if (len === 0) continue;

    const entry = covered?.get(regionKey(region.sourceId, region.target, leaf?.rawStart));
    const starts = entry?.starts;
    const ends = entry?.ends;
    const spanCount = starts ? starts.length : 0;
    let nextSpan = 0;
    let coveredTo = 0;

    const plainLeaf = isPlainLeaf(leaf, text);
    const leafKey = modelField(leaf, text);
    const leafKeyFlags = leaf !== undefined ? getKeyFlags(leafKey) : 0;
    const leafLeftPrefix = leaf !== undefined ? `"${leafKey}": ` : '';

    const deepEscapes = text.includes('\\\\');
    let lineStart = 0;
    let lineEnd = text.indexOf('\n');
    if (lineEnd < 0) lineEnd = len;

    let pos = 0;
    while (pos < len) {
      const tokStart = pos;
      let tokHasDigit = false;
      let tokHasUnicode = false;
      while (pos < len) {
        const ch = text.charCodeAt(pos);
        if (ch < 128) {
          const tc = TOKEN_CHAR[ch]!;
          if (tc !== 0) {
            if (tc === 2) tokHasDigit = true;
            pos++;
            continue;
          }
          // Internal apostrophe between letters: O'Connor, D'Amours
          if (
            ch === 39 /* ' */ &&
            pos > tokStart &&
            pos + 1 < len &&
            text.charCodeAt(pos - 1) < 128 &&
            IS_LETTER[text.charCodeAt(pos - 1)!] === 1 &&
            text.charCodeAt(pos + 1) < 128 &&
            IS_LETTER[text.charCodeAt(pos + 1)!] === 1
          ) {
            pos++;
            continue;
          }
          if (
            ch === 58 && pos > tokStart &&
            pos + 1 < len &&
            text.charCodeAt(pos - 1) >= 48 &&
            text.charCodeAt(pos - 1) <= 57 &&
            text.charCodeAt(pos + 1) >= 48 &&
            text.charCodeAt(pos + 1) <= 57
          ) {
            tokHasDigit = true;
            pos++;
            continue;
          }
          if (ch === 37 /* % */ && pos > tokStart && isEncodedSignatureByte(text, pos, len)) {
            tokHasDigit = true;
            pos += 3;
            continue;
          }
        } else {
          const letters = pos === tokStart ? LETTER_START : LETTER_CONTINUATION;
          letters.lastIndex = pos;
          if (letters.test(text)) {
            tokHasUnicode = true;
            pos = letters.lastIndex;
            continue;
          }
        }
        break;
      }

      if (pos === tokStart) {
        if (text.charCodeAt(pos) === 10) {
          lineStart = pos + 1;
          lineEnd = text.indexOf('\n', lineStart);
          if (lineEnd < 0) lineEnd = len;
        }
        pos++;
        continue;
      }

      let tokEnd = pos;
      // Preserve trailing Base64 padding (`=` or `==`) on long Base64-like tokens
      if (
        tokEnd - tokStart >= 16 &&
        tokEnd < len &&
        text.charCodeAt(tokEnd) === 61 /* = */ &&
        (tokEnd + 1 >= len ||
          text.charCodeAt(tokEnd + 1) === 61 ||
          text.charCodeAt(tokEnd + 1) <= 32 ||
          text.charCodeAt(tokEnd + 1) === 34 ||
          text.charCodeAt(tokEnd + 1) === 39 ||
          text.charCodeAt(tokEnd + 1) === 44 ||
          text.charCodeAt(tokEnd + 1) === 59 ||
          text.charCodeAt(tokEnd + 1) === 38)
      ) {
        while (tokEnd < len && tokEnd - pos < 2 && text.charCodeAt(tokEnd) === 61) tokEnd++;
        pos = tokEnd;
      }
      while (tokEnd > tokStart && IS_TRIM[text.charCodeAt(tokEnd - 1)!] === 1) tokEnd--;
      if (tokEnd === tokStart) continue;

      if (text.charCodeAt(tokStart) !== 47) {
        if (starts) {
          while (nextSpan < spanCount && starts[nextSpan]! < tokEnd) {
            const e = ends![nextSpan]!;
            if (e > coveredTo) coveredTo = e;
            nextSpan++;
          }
          if (coveredTo > tokStart) continue;
        }
        emitSpan(
          region, text, len, leaf, plainLeaf, leafKey, leafKeyFlags, leafLeftPrefix,
          tokStart, tokEnd, tokHasDigit, tokHasUnicode, false, 0, 0, lineStart, lineEnd, deepEscapes, visit,
        );
      } else {
        let segStart = tokStart;
        let prevKeyStart = -1;
        let prevKeyEnd = -1;
        while (segStart < tokEnd) {
          while (segStart < tokEnd && text.charCodeAt(segStart) === 47) segStart++;
          if (segStart >= tokEnd) break;
          let segEnd = segStart + 1;
          const first = text.charCodeAt(segStart);
          let segHasDigit = first >= 48 && first <= 57;
          let segHasUnicode = first >= 128;
          while (segEnd < tokEnd) {
            const c = text.charCodeAt(segEnd);
            if (c === 47) break;
            if (c >= 48 && c <= 57) segHasDigit = true;
            if (c >= 128) segHasUnicode = true;
            segEnd++;
          }
          let skip = false;
          if (starts) {
            while (nextSpan < spanCount && starts[nextSpan]! < segEnd) {
              const e = ends![nextSpan]!;
              if (e > coveredTo) coveredTo = e;
              nextSpan++;
            }
            if (coveredTo > segStart) skip = true;
          }
          if (!skip) {
            emitSpan(
              region, text, len, leaf, plainLeaf, leafKey, leafKeyFlags, leafLeftPrefix,
              segStart, segEnd, segHasDigit, segHasUnicode, prevKeyStart >= 0, prevKeyStart, prevKeyEnd,
              lineStart, lineEnd, deepEscapes, visit,
            );
          }
          prevKeyStart = segStart;
          prevKeyEnd = segEnd;
          segStart = segEnd + 1;
        }
      }
    }
  }
}

/**
 * Find candidate values and their surrounding context windows.
 * Anything a rule already caught is skipped.
 */
export function extractCandidates(regions: SearchRegion[], findings: RawFinding[]): Candidate[] {
  const out: Candidate[] = [];
  forEachCandidate(
    regions,
    findings,
    (region, start, end, value, key, _flags, explicit, lText, lStart, lEnd, rText, rStart, rEnd) => {
      out.push({
        region,
        start,
        end,
        value,
        key,
        explicit,
        leftCtx: lText.slice(lStart, lEnd),
        rightCtx: rText.slice(rStart, rEnd),
      });
    },
  );
  return out;
}
