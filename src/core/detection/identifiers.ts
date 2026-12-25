import { ID_PREFIX_LABELS, NON_ID_PREFIXES } from './rules.ts';
import { isWordOrDashChar, normalizeLookupKey, type TextSpanMatch } from './shared.ts';

const POSIX_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])\/(?:Users|home)\/[A-Za-z0-9._-]{1,64}(?=$|[/\s"'`,;:)\]}<>])/g;
const WIN_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\s\\/:*?"<>|'`()[\]{},;]+/g;

const PHONE_PATTERNS: ReadonlyArray<RegExp> = [
  /(?<![A-Za-z0-9+])\+\d{1,3}[-.\s](?:\(\d{1,4}\)[-.\s]?)?\d{2,4}[-.\s]\d{3,4}(?:[-.\s]\d{2,4})?(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9+])\+\d{1,3}[ \t]\d{3,5}[ \t]\d{5,7}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9+])\+[1-9]\d{9,14}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])\(\d{3}\)[-.\s]?\d{3}[-.\s]\d{4}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9-])(?:1[-.])?\d{3}[-.]\d{3}[-.]\d{4}(?![A-Za-z0-9-])/g,
];

const LABELED_PHONE_RE =
  /\b(?:phone|tel|telephone|telefono|mobile|cell|fax|callback[ \t]+tel|alt)[ \t]*(?:=>|[:=])[ \t]*["']?(\+?\d{3,5}[ \t]\d{3,6}(?:[ \t]\d{3,4})?)(?![A-Za-z0-9])/gi;

const PREFIXED_ID_RE =
  /(?<![A-Za-z0-9_-])([A-Z]{2,8})-(\d{3,18})(?![A-Za-z0-9_-])/g;
const UUID_RE =
  /(?<![A-Za-z0-9-])[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}(?![A-Za-z0-9-])/g;

function countDigits(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch >= 48 && ch <= 57) count += 1;
  }
  return count;
}

export function scanUserDirs(text: string, out: TextSpanMatch[]): void {
  if (text.includes('/Users/') || text.includes('/home/')) {
    POSIX_USER_DIR_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = POSIX_USER_DIR_RE.exec(text)) !== null) {
      const value = m[0];
      out.push({
        start: m.index,
        end: m.index + value.length,
        category: 'user_dir',
        severity: 'suggest',
        reason: 'User home directory path detected',
        matchValue: value,
        lookupKey: normalizeLookupKey('user_dir', value),
        labelPrefix: 'USER_DIR',
        userDefined: false,
      });
    }
  }

  if (text.includes('Users\\') || text.includes('Users/')) {
    WIN_USER_DIR_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIN_USER_DIR_RE.exec(text)) !== null) {
      const value = m[0];
      out.push({
        start: m.index,
        end: m.index + value.length,
        category: 'user_dir',
        severity: 'suggest',
        reason: 'Windows user home directory path detected',
        matchValue: value,
        lookupKey: normalizeLookupKey('user_dir', value),
        labelPrefix: 'USER_DIR',
        userDefined: false,
      });
    }
  }
}

export function scanPhoneNumbers(text: string, out: TextSpanMatch[]): void {
  for (const pattern of PHONE_PATTERNS) {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      const value = m[0];
      const digits = countDigits(value);
      if (digits < 7 || digits > 15) continue;

      // Reject if immediately part of a longer hyphenated code/UUID or version
      const before = m.index > 0 ? text.charCodeAt(m.index - 1) : 0;
      const after = m.index + value.length < text.length ? text.charCodeAt(m.index + value.length) : 0;
      if (before === 46 && isWordOrDashChar(after)) continue;

      out.push({
        start: m.index,
        end: m.index + value.length,
        category: 'phone',
        severity: 'suggest',
        reason: 'Phone number format detected',
        matchValue: value,
        lookupKey: normalizeLookupKey('phone', value),
        labelPrefix: 'PHONE',
        userDefined: false,
      });
    }
  }

  LABELED_PHONE_RE.lastIndex = 0;
  let lm: RegExpExecArray | null;
  while ((lm = LABELED_PHONE_RE.exec(text)) !== null) {
    const value = lm[1]!;
    const digits = countDigits(value);
    if (digits < 9 || digits > 15) continue;
    const start = lm.index + lm[0].length - value.length;
    out.push({
      start,
      end: start + value.length,
      category: 'phone',
      severity: 'suggest',
      reason: 'Labeled phone number detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('phone', value),
      labelPrefix: 'PHONE',
      userDefined: false,
    });
  }
}

/** Digits and phone punctuation, with at least one part written as a URL escape */
const ENCODED_PHONE_RE =
  /(?:(?<![A-Za-z0-9%.+-])|(?<=%20))(?=[\d.+()-]*%2[089BD])(?:%2[089BD]|\(\d{1,4}\)|[\d.+-]){7,64}(?![A-Za-z0-9%])/gi;
const WHOLE_PHONE_PATTERNS = PHONE_PATTERNS.map((p) => new RegExp(`^${p.source}$`));

/** A phone number in a URL: ?phone=%2B1-905-555-0142. It gets the same label as +1-905-555-0142. */
export function scanEncodedPhoneNumbers(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('%2')) return;
  for (const m of text.matchAll(ENCODED_PHONE_RE)) {
    const value = m[0];
    // In a query a plain + is a space.
    const decoded = decodeURIComponent(value.replace(/\+/g, ' '));
    const digits = countDigits(decoded);
    if (digits < 7 || digits > 15 || !WHOLE_PHONE_PATTERNS.some((p) => p.test(decoded))) continue;
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'phone',
      severity: 'suggest',
      reason: 'URL-encoded phone number detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('phone', decoded),
      labelPrefix: 'PHONE',
      userDefined: false,
    });
  }
}

export function scanIdentifiers(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('-')) return;

  UUID_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = UUID_RE.exec(text)) !== null) {
    const value = m[0];
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: 'suggest',
      reason: 'UUID identifier detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('identifier', value),
      labelPrefix: 'UUID',
      userDefined: false,
    });
  }

  PREFIXED_ID_RE.lastIndex = 0;
  while ((m = PREFIXED_ID_RE.exec(text)) !== null) {
    const value = m[0];
    const prefix = m[1];
    if (!prefix || NON_ID_PREFIXES.has(prefix)) continue;

    // Exclude YYYY-MM-DD-like or version fragments
    const labelPrefix = ID_PREFIX_LABELS[prefix] ?? 'ID';
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: 'suggest',
      reason: `Structured identifier (${value}) detected`,
      matchValue: value,
      lookupKey: normalizeLookupKey('identifier', value),
      labelPrefix,
      userDefined: false,
    });
  }
}

const CARD_RE = /(?<![A-Za-z0-9_.+-])(?:\d{4}([ -])\d{4}\1\d{4}\1\d{1,4}|\d{4}([ -])\d{6}\2\d{4,5}|\d{13,19})(?![A-Za-z0-9_-]|\.\d)/g;
/** Visa, Mastercard, American Express, Discover, JCB, Diners Club */
const CARD_ISSUER_RE =
  /^(?:4(?:\d{12}|\d{15}|\d{18})|(?:5[1-5]\d\d|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720)\d{12}|3[47]\d{13}|6(?:011|4[4-9]\d|5\d\d)\d{12}|35\d{14}|3(?:0[0-5]|[689]\d)\d{11})$/;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) d = d > 4 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

/** Card numbers: a known issuer, the right length, and a valid check digit. */
export function scanCardNumbers(text: string, out: TextSpanMatch[]): void {
  CARD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CARD_RE.exec(text)) !== null) {
    const value = m[0];
    const digits = value.replace(/\D/g, '');
    if (!CARD_ISSUER_RE.test(digits) || !passesLuhn(digits)) continue;
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: 'mask',
      reason: 'Card number detected',
      matchValue: value,
      // The same card with and without spaces gets one label.
      lookupKey: digits,
      labelPrefix: 'CARD',
      userDefined: false,
    });
  }
}

const SSN_RE = /(?<![A-Za-z0-9_.-])\d{3}-\d{2}-\d{4}(?![A-Za-z0-9_-])/g;
/** Numbers that were never issued. They are masked only beside a label. */
const UNUSED_SSN_RE = /^(?:000|666|9)|-00-|-0000$/;

/** US Social Security numbers. Masked beside a label that says so, suggested otherwise. */
export function scanSsns(text: string, out: TextSpanMatch[]): void {
  SSN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SSN_RE.exec(text)) !== null) {
    const labeled = /ssn|social.?security/i.test(text.slice(Math.max(0, m.index - 32), m.index));
    if (!labeled && UNUSED_SSN_RE.test(m[0])) continue;
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      category: 'identifier',
      severity: labeled ? 'mask' : 'suggest',
      reason: 'Social Security number format detected',
      matchValue: m[0],
      lookupKey: normalizeLookupKey('identifier', m[0]),
      labelPrefix: 'SSN',
      userDefined: false,
    });
  }
}

const SIN_RE = /(?<![A-Za-z0-9])(?:sin|social.?insurance(?:.?(?:no|number))?)["']?\s*(?:=>|[:=])?\s*["']?(\d{3}([ -]?)\d{3}\2\d{3})(?![A-Za-z0-9_-])/gi;

/** Canadian Social Insurance numbers. Only beside a label, because the format is so common. */
export function scanSins(text: string, out: TextSpanMatch[]): void {
  for (const m of text.matchAll(SIN_RE)) {
    const value = m[1]!;
    const end = m.index + m[0].length;
    out.push({
      start: end - value.length,
      end,
      category: 'identifier',
      severity: 'mask',
      reason: 'Social Insurance number detected',
      matchValue: value,
      lookupKey: value.replace(/\D/g, ''),
      labelPrefix: 'SIN',
      userDefined: false,
    });
  }
}

const COLON_BYTES_RE = /(?<![0-9A-Za-z:])[0-9A-Za-z]{2}(?::[0-9A-Za-z]{2}){5,}(?![0-9A-Za-z:])/g;

/** Certificate serial numbers, fingerprints and MAC addresses: 00:1a:2b:3c:4d:5e */
export function scanColonBytes(text: string, out: TextSpanMatch[]): void {
  if (!text.includes(':')) return;
  for (const m of text.matchAll(COLON_BYTES_RE)) {
    const value = m[0];
    const isMac = value.length === 17;
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: 'suggest',
      reason: isMac ? 'MAC address detected' : 'Serial number or fingerprint detected',
      matchValue: value,
      lookupKey: value.toLowerCase(),
      labelPrefix: isMac ? 'MAC' : 'FINGERPRINT',
      userDefined: false,
    });
  }
}
