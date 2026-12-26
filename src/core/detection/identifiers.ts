import { ID_PREFIX_LABELS, NON_ID_PREFIXES } from './rules.ts';
import { isWordOrDashChar, normalizeLookupKey, type TextSpanMatch } from './shared.ts';

const POSIX_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])\/(?:Users|home)\/[A-Za-z0-9._-]{1,64}(?=$|[/\s"'`,;:)\]}<>])/g;
const WIN_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\s\\/:*?"<>|'`()[\]{},;]+/g;

const PHONE_PATTERNS: ReadonlyArray<RegExp> = [
  /(?<![A-Za-z0-9+])\+[1-9]\d{0,2}[-.\s](?:\(\d{1,4}\)[-.\s]?)?\d{1,4}(?:[-.\s]\d{2,8}){1,4}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9+])\+[1-9]\d{0,2}[ \t]\d{2,5}[ \t]\d{5,8}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9+])\+[1-9]\d{9,14}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9+]|\d[ .-])00[1-9]\d{0,2}[ \t-](?:\(\d{1,4}\)[ \t-]?)?\d{2,5}(?:[ \t-]\d{2,6}){1,3}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9])\(\d{2,3}\)[-.\s]?\d{3,5}[-.\s]\d{4}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?(?![A-Za-z0-9])/gi,
  /(?<![A-Za-z0-9-])(?:1[-.])?\d{3}[-.]\d{3}[-.]\d{4}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?(?![A-Za-z0-9-])/gi,
];

const LABELED_PHONE_RE =
  /(?:\b(?:phone|tel\.?|telephone|téléphone|telefono|telefone|mobile|cell|fax|whatsapp|wa|callback[ \t]+tel|alt)|電話)(?:(?:\\*["'])?[ \t]*(?:=>|[:=])[ \t]*(?:\\*["'])?|(?<=\.)[ \t]+)(\+?\d{1,5}(?:[ \t.-]\d{2,6}){1,4}(?:[ \t]*(?:ext\.?|x)[ \t]*\d{1,6})?)(?![A-Za-z0-9])/gi;

const PREFIXED_ID_RE =
  /(?<![A-Za-z0-9_-])([A-Z]{2,8})-(\d{3,18})(?![A-Za-z0-9_-])/g;
const UUID_RE =
  /(?<![A-Za-z0-9-])[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}(?![A-Za-z0-9-])/g;

/** The `traceparent` header of the W3C trace standard: version, trace, parent and flags */
const TRACE_PARENT_RE = /(?<![A-Za-z0-9-])[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}(?![A-Za-z0-9-])/g;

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
      const basePart = value.replace(/[ \t]*(?:ext\.?|x)[ \t]*\d{1,6}$/i, '');
      const digits = countDigits(basePart);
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
    const basePart = value.replace(/[ \t]*(?:ext\.?|x)[ \t]*\d{1,6}$/i, '');
    const digits = countDigits(basePart);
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

/** Digits and phone punctuation, with at least one part written as a URL escape (1–3 layers). */
const ENCODED_PHONE_RE =
  /(?:(?<![A-Za-z0-9%.+-])|(?<=%(?:2F|20|3D|26|3F|252F|2520|253D|2526|253F)))(?=[\d.+()-]*%(?:25){0,2}2[089BD])(?:%(?:25){0,2}2[089BD]|\(\d{1,4}\)|[\d.+-]){7,96}(?![A-Za-z0-9%])/gi;
const WHOLE_PHONE_PATTERNS = PHONE_PATTERNS.map((p) => new RegExp(`^${p.source}$`, 'i'));

function decodeUrlPhone(raw: string): string | null {
  let cur = raw;
  for (let i = 0; i < 3; i++) {
    if (!/%[0-9a-f]{2}/i.test(cur)) break;
    try {
      const next = decodeURIComponent(cur.replace(/\+/g, ' '));
      if (next === cur) break;
      cur = next;
    } catch {
      return null;
    }
  }
  return cur;
}

/** A phone number in a URL: ?phone=%2B1-905-555-0142 or %252B1-905-555-0142. */
export function scanEncodedPhoneNumbers(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('%2')) return;
  for (const m of text.matchAll(ENCODED_PHONE_RE)) {
    const value = m[0];
    const decoded = decodeUrlPhone(value);
    if (!decoded) continue;
    const basePart = decoded.replace(/[ \t]*(?:ext\.?|x)[ \t]*\d{1,6}$/i, '');
    const digits = countDigits(basePart);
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

  TRACE_PARENT_RE.lastIndex = 0;
  while ((m = TRACE_PARENT_RE.exec(text)) !== null) {
    const value = m[0];
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: 'suggest',
      reason: 'Trace identifier detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('identifier', value),
      labelPrefix: 'TRACE',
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

const CARD_RE = /(?<![A-Za-z0-9_.+-])(?:\d{4}([ .-]|%20)\d{4}\1\d{4}\1\d{1,4}|\d{4}([ .-]|%20)\d{6}\2\d{4,5}|\d{13,19})(?![A-Za-z0-9_-]|\.\d)/gi;
const TRACK1_RE = /%B(\d{13,19})\^([^^\r\n]{2,40})\^(\d{4}[^?\r\n"']{0,60})\??/g;
const TRACK2_RE = /(?:;(\d{13,19})=(\d{4}[^?\r\n"']{0,48})\??|(?<![A-Za-z0-9])(\d{13,19})D(\d{4}[0-9A-F]{4,32})(?![A-Za-z0-9]))/g;
const PROSE_CVV_RE = /\b(?:security[ \t]+code|cvv2?|cvc2?|cid)[ \t]*(?:is|:|=)?[ \t]*(\d{3,4})\b/gi;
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

const CARD_WORD_BEFORE_RE =
  /(?<![A-Za-z])(?:card|pan|visa|mastercard|amex|discover)(?:[ _-]?(?:no|num|number|pan))?\.?["']?[ \t]*[:=#]?[ \t]*["']?$/i;

/** A mistyped or made-up card fails the check digit. Dashes between groups of four, or the word `card`, still give it away. */
function looksLikeCard(text: string, start: number, value: string): boolean {
  return /^\d{4}(-\d{4}){3}$/.test(value) || CARD_WORD_BEFORE_RE.test(text.slice(Math.max(0, start - 32), start));
}

/** Card numbers & PCI magstripe Track 1/2: a known issuer, the right length, and a valid check digit or a clear context. */
export function scanCardNumbers(text: string, out: TextSpanMatch[]): void {
  let foundCard = false;

  if (text.includes('%B')) {
    TRACK1_RE.lastIndex = 0;
    let tm: RegExpExecArray | null;
    while ((tm = TRACK1_RE.exec(text)) !== null) {
      const pan = tm[1]!;
      if (!CARD_ISSUER_RE.test(pan) || !passesLuhn(pan)) continue;
      foundCard = true;
      out.push({
        start: tm.index,
        end: tm.index + tm[0].length,
        category: 'identifier',
        severity: 'mask',
        reason: 'PCI magstripe Track 1 data detected',
        matchValue: tm[0],
        lookupKey: pan,
        labelPrefix: 'CARD',
        userDefined: false,
      });
    }
  }
  if (text.includes(';') || text.includes('D')) {
    TRACK2_RE.lastIndex = 0;
    let tm: RegExpExecArray | null;
    while ((tm = TRACK2_RE.exec(text)) !== null) {
      const pan = tm[1] ?? tm[3]!;
      if (!CARD_ISSUER_RE.test(pan) || !passesLuhn(pan)) continue;
      foundCard = true;
      out.push({
        start: tm.index,
        end: tm.index + tm[0].length,
        category: 'identifier',
        severity: 'mask',
        reason: 'PCI magstripe Track 2 data detected',
        matchValue: tm[0],
        lookupKey: pan,
        labelPrefix: 'CARD',
        userDefined: false,
      });
    }
  }

  CARD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CARD_RE.exec(text)) !== null) {
    const value = m[0];
    const digits = value.replace(/%20|\D/gi, '');
    if (!CARD_ISSUER_RE.test(digits) || !(passesLuhn(digits) || looksLikeCard(text, m.index, value))) continue;
    foundCard = true;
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

  // Prose card security code when a valid Luhn card or explicit card-issuer/card-ending reference is present.
  if (foundCard || /\b(?:card[ \t]+ending|visa|mastercard|amex|american[ \t]+express|discover)\b/i.test(text)) {
    PROSE_CVV_RE.lastIndex = 0;
    let cm: RegExpExecArray | null;
    while ((cm = PROSE_CVV_RE.exec(text)) !== null) {
      const code = cm[1]!;
      const start = cm.index + cm[0].length - code.length;
      out.push({
        start,
        end: start + code.length,
        category: 'credential',
        severity: 'mask',
        reason: 'Card security code beside card reference detected',
        matchValue: code,
        lookupKey: code,
        labelPrefix: 'CVV',
        userDefined: false,
      });
    }
  }
}

const SSN_RE = /(?<![A-Za-z0-9_.-])\d{3}([ -])\d{2}\1\d{4}(?![A-Za-z0-9_-])/g;
/** Numbers that were never issued. They are masked only beside a label. */
const UNUSED_SSN_RE = /^(?:000|666|9)|[ -]00[ -]|[ -]0000$/;

/** US Social Security numbers and ITINs. Masked beside a label that says so, suggested otherwise. */
export function scanSsns(text: string, out: TextSpanMatch[]): void {
  SSN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SSN_RE.exec(text)) !== null) {
    const sep = m[1];
    const end = m.index + m[0].length;
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    const after = text.slice(end, Math.min(text.length, end + 36));
    const isItin = /\b(?:itin|taxpayer[ \t]+id(?:entification)?(?:[ \t]+number)?)\b/i.test(before);
    const isSsn = /ssn\d?|social.?security/i.test(before) || /\bfor\s+key\s+['"][^'"]*ssn/i.test(after);
    const labeled = isSsn || isItin;
    if (sep === ' ' && !labeled) continue;
    if (!labeled && UNUSED_SSN_RE.test(m[0])) continue;
    out.push({
      start: m.index,
      end,
      category: 'identifier',
      severity: labeled ? 'mask' : 'suggest',
      reason: isItin ? 'US Individual Taxpayer Identification Number detected' : 'Social Security number format detected',
      matchValue: m[0],
      lookupKey: normalizeLookupKey('identifier', m[0]),
      labelPrefix: isItin ? 'ITIN' : 'SSN',
      userDefined: false,
    });
  }
}

const SIN_RE =
  /(?<![A-Za-z0-9])(?:(?:ca[_-]?)?sin\d*|social.?insurance(?:.?(?:no|number))?)(?:\\*["'])?\s*(?:=>|[:=>])?\s*(?:\\*["'])?(\d{3}([ -]?)\d{3}\2\d{3})(?![A-Za-z0-9_-])/gi;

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

/** ISO 13616 country lengths for IBAN validation. */
const IBAN_LENGTHS: Record<string, number> = {
  AL: 28, AD: 24, AT: 20, AZ: 28, BH: 22, BY: 28, BE: 16, BA: 20, BR: 29, BG: 22,
  CR: 22, HR: 21, CY: 28, CZ: 24, DK: 18, DO: 28, TL: 23, EE: 20, FO: 18, FI: 18,
  FR: 27, GE: 22, DE: 22, GI: 23, GR: 27, GL: 18, GT: 28, HU: 28, IS: 26, IQ: 23,
  IE: 22, IL: 23, IT: 27, JO: 30, KZ: 20, XK: 20, KW: 30, LV: 21, LB: 28, LI: 21,
  LT: 20, LU: 20, MK: 19, MT: 31, MR: 27, MU: 30, MC: 27, MD: 24, ME: 22, NL: 18,
  NO: 15, PK: 24, PS: 29, PL: 28, PT: 25, QA: 29, RO: 24, LC: 32, SM: 27, ST: 25,
  SA: 24, RS: 22, SC: 31, SK: 24, SI: 19, ES: 24, SE: 24, CH: 21, TN: 24, TR: 26,
  UA: 29, AE: 23, GB: 22, VA: 22, VG: 24,
};

const IBAN_RE =
  /(?<![A-Za-z0-9])([A-Za-z]{2}\d{2}(?:([ \t-]?)[A-Za-z0-9]{4}(?:\2[A-Za-z0-9]{4}){1,6}(?:\2[A-Za-z0-9]{1,4})?))(?![A-Za-z0-9])/g;

function passesIbanMod97(compact: string): boolean {
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let rem = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const c = rearranged.charCodeAt(i);
    if (c >= 48 && c <= 57) {
      rem = (rem * 10 + (c - 48)) % 97;
    } else if (c >= 65 && c <= 90) {
      const val = c - 55; // A=10 .. Z=35
      rem = (rem * 100 + val) % 97;
    } else {
      return false;
    }
  }
  return rem === 1;
}

/** International Bank Account Numbers (compact, space-grouped, hyphen-grouped, or lowercase), validated with ISO 13616 length + mod-97. */
export function scanIbans(text: string, out: TextSpanMatch[]): void {
  IBAN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IBAN_RE.exec(text)) !== null) {
    const value = m[1]!;
    const compact = value.replace(/[ \t-]+/g, '').toUpperCase();
    const expectedLen = IBAN_LENGTHS[compact.slice(0, 2)];
    if (!expectedLen || compact.length !== expectedLen) continue;
    if (!passesIbanMod97(compact)) continue;
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: 'mask',
      reason: 'IBAN account number detected',
      matchValue: value,
      lookupKey: compact,
      labelPrefix: 'IBAN',
      userDefined: false,
    });
  }
}

const INVALID_NINO_PREFIXES = new Set(['BG', 'GB', 'NK', 'KN', 'TN', 'NT', 'ZZ']);
const NINO_RE =
  /(?<![A-Za-z0-9])(QQ|[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z])([ \t-]?)(\d{2})\2(\d{2})\2(\d{2})\2([A-D])(?![A-Za-z0-9])/gi;

/** UK National Insurance numbers (e.g. QQ 12 34 56 C or AB123456C). */
export function scanNinos(text: string, out: TextSpanMatch[]): void {
  NINO_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NINO_RE.exec(text)) !== null) {
    const prefix = m[1]!.toUpperCase();
    if (INVALID_NINO_PREFIXES.has(prefix)) continue;
    const value = m[0];
    const compact = value.replace(/[ \t-]+/g, '').toUpperCase();
    const before = text.slice(Math.max(0, m.index - 36), m.index);
    const labeled = /\b(?:nino|ni[\s_-]?num(?:ber)?|national[\s_-]?insurance)\b/i.test(before);
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: labeled ? 'mask' : 'suggest',
      reason: 'UK National Insurance number detected',
      matchValue: value,
      lookupKey: compact,
      labelPrefix: 'NINO',
      userDefined: false,
    });
  }
}

function passesCpfCheck(digits: string): boolean {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += (digits.charCodeAt(i) - 48) * (10 - i);
  let d1 = (sum * 10) % 11;
  if (d1 === 10) d1 = 0;
  if (d1 !== digits.charCodeAt(9) - 48) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += (digits.charCodeAt(i) - 48) * (11 - i);
  let d2 = (sum * 10) % 11;
  if (d2 === 10) d2 = 0;
  return d2 === digits.charCodeAt(10) - 48;
}

function passesNhsMod11(digits: string): boolean {
  if (digits.length !== 10) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += (digits.charCodeAt(i) - 48) * (10 - i);
  const check = 11 - (sum % 11);
  const expected = check === 11 ? 0 : check;
  return expected !== 10 && expected === digits.charCodeAt(9) - 48;
}

export function passesAbaRouting(digits: string): boolean {
  if (digits.length !== 9) return false;
  const d = (i: number) => digits.charCodeAt(i) - 48;
  const sum = 3 * (d(0) + d(3) + d(6)) + 7 * (d(1) + d(4) + d(7)) + (d(2) + d(5) + d(8));
  return sum !== 0 && sum % 10 === 0;
}

function passesDeaCheck(code: string): boolean {
  if (!/^[A-Z]{2}\d{7}$/.test(code)) return false;
  const d = (i: number) => code.charCodeAt(i + 2) - 48;
  return (d(0) + d(2) + d(4) + 2 * (d(1) + d(3) + d(5))) % 10 === d(6);
}

const CPF_FMT_RE = /(?<![A-Za-z0-9.])(\d{3}\.\d{3}\.\d{3}-\d{2})(?![A-Za-z0-9-])/g;
const CPF_LABELED_RE = /\bcpf\b[^\d\r\n]{0,12}(\d{11})(?![A-Za-z0-9])/gi;
const AADHAAR_LABELED_RE = /\b(?:aadhaar|aadhar|uidai)\b[^\d\r\n]{0,16}([2-9]\d{3}[ \t-]?\d{4}[ \t-]?\d{4})(?![A-Za-z0-9])/gi;
const NIR_RE = /(?<![A-Za-z0-9])([12][ \t]?\d{2}[ \t]?(?:0[1-9]|1[0-2]|[2-9]\d)[ \t]?(?:\d{2}|2[AB])[ \t]?\d{3}[ \t]?\d{3}(?:[ \t]?\d{2})?)(?![A-Za-z0-9])/g;
const NHS_LABELED_RE = /\bnhs(?:[ \t_-]?(?:no|num|number))?\b[^\d\r\n]{0,16}(\d{3}[ \t-]?\d{3}[ \t-]?\d{4})(?![A-Za-z0-9])/gi;
const STEUER_LABELED_RE = /\b(?:steuer[_-]?(?:id|identifikationsnummer)|idnr)\b[^\d\r\n]{0,16}(\d{2}[ \t]?\d{3}[ \t]?\d{3}[ \t]?\d{3})(?![A-Za-z0-9])/gi;
const TFN_LABELED_RE = /\b(?:tfn|tax[ \t_-]?file[ \t_-]?number)\b[^\d\r\n]{0,16}(\d{3}[ \t-]?\d{3}[ \t-]?\d{2,3})(?![A-Za-z0-9])/gi;
const AU_MEDICARE_LABELED_RE = /\bmedicare\b[^\d\r\n]{0,16}(\d{4}[ \t]?\d{5}[ \t]?\d(?:[ \t]?\d)?)(?![A-Za-z0-9])/gi;
const US_MBI_LABELED_RE = /\b(?:mbi|medicare)\b[^A-Za-z0-9\r\n]{0,20}([1-9][A-HJ-NP-RT-Y][A-HJ-NP-RT-Y0-9]\d-?[A-HJ-NP-RT-Y][A-HJ-NP-RT-Y0-9]\d-?[A-HJ-NP-RT-Y]{2}\d{2})(?![A-Za-z0-9])/gi;
const OHIP_RE = /(?<![A-Za-z0-9])(\d{4}-\d{3}-\d{3}[ -][A-Z]{2})(?![A-Za-z0-9])/g;
const NPI_LABELED_RE = /\bnpi\b[^\d\r\n]{0,16}([12]\d{9})(?![A-Za-z0-9])/gi;
const DEA_LABELED_RE = /\bdea\b[^A-Za-z0-9\r\n]{0,16}([A-Z]{2}\d{7})(?![A-Za-z0-9])/gi;
const ABA_LABELED_RE = /\b(?:aba|routing)(?:[ \t_-]?(?:no|num|number))?\b[^\d\r\n]{0,16}(\d{9})(?![A-Za-z0-9])/gi;

/** Global national IDs, healthcare IDs, and banking routing codes (checksummed or strictly labeled). */
export function scanGlobalNationalIds(text: string, out: TextSpanMatch[]): void {
  let m: RegExpExecArray | null;

  // Brazilian CPF (mod-11 checksummed)
  if (text.includes('.') && text.includes('-')) {
    CPF_FMT_RE.lastIndex = 0;
    while ((m = CPF_FMT_RE.exec(text)) !== null) {
      const value = m[1]!;
      const digits = value.replace(/\D/g, '');
      if (!passesCpfCheck(digits)) continue;
      out.push({
        start: m.index,
        end: m.index + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'Brazilian CPF detected',
        matchValue: value,
        lookupKey: digits,
        labelPrefix: 'CPF',
        userDefined: false,
      });
    }
  }
  if (/cpf/i.test(text)) {
    CPF_LABELED_RE.lastIndex = 0;
    while ((m = CPF_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      if (!passesCpfCheck(value)) continue;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'Brazilian CPF detected',
        matchValue: value,
        lookupKey: value,
        labelPrefix: 'CPF',
        userDefined: false,
      });
    }
  }

  // Indian Aadhaar (labeled)
  if (/aadhaa?r|uidai/i.test(text)) {
    AADHAAR_LABELED_RE.lastIndex = 0;
    while ((m = AADHAAR_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'Indian Aadhaar number detected',
        matchValue: value,
        lookupKey: value.replace(/\D/g, ''),
        labelPrefix: 'AADHAAR',
        userDefined: false,
      });
    }
  }

  // French NIR / INSEE (labeled or exact 15-digit mod-97)
  if (/\b(?:nir|insee|sécurité|securite|ssn|numéro)\b/i.test(text) || /[12] \d{2} \d{2} \d{2} \d{3} \d{3}/.test(text)) {
    NIR_RE.lastIndex = 0;
    while ((m = NIR_RE.exec(text)) !== null) {
      const value = m[1]!;
      const compact = value.replace(/[ \t]+/g, '');
      const labeled = /\b(?:nir|insee|sécurité|securite)\b/i.test(text.slice(Math.max(0, m.index - 40), m.index));
      if (compact.length === 15) {
        const body = compact.slice(0, 13).replace('2A', '19').replace('2B', '18');
        const key = Number(compact.slice(13));
        const mod97 = 97 - Number(BigInt(body) % 97n);
        if (mod97 !== key && !labeled) continue;
      } else if (!labeled) {
        continue;
      }
      out.push({
        start: m.index,
        end: m.index + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'French NIR/INSEE number detected',
        matchValue: value,
        lookupKey: compact,
        labelPrefix: 'NIR',
        userDefined: false,
      });
    }
  }

  // UK NHS Number (labeled + mod-11 check)
  if (/nhs/i.test(text)) {
    NHS_LABELED_RE.lastIndex = 0;
    while ((m = NHS_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      const digits = value.replace(/\D/g, '');
      if (!passesNhsMod11(digits)) continue;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'UK NHS number detected',
        matchValue: value,
        lookupKey: digits,
        labelPrefix: 'NHS',
        userDefined: false,
      });
    }
  }

  // German Steuer-ID (labeled)
  if (/steuer|idnr/i.test(text)) {
    STEUER_LABELED_RE.lastIndex = 0;
    while ((m = STEUER_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'German Steuer-ID detected',
        matchValue: value,
        lookupKey: value.replace(/\D/g, ''),
        labelPrefix: 'TAX_ID',
        userDefined: false,
      });
    }
  }

  // Australian TFN (labeled)
  if (/tfn|tax[ \t_-]?file/i.test(text)) {
    TFN_LABELED_RE.lastIndex = 0;
    while ((m = TFN_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'Australian TFN detected',
        matchValue: value,
        lookupKey: value.replace(/\D/g, ''),
        labelPrefix: 'TAX_ID',
        userDefined: false,
      });
    }
  }

  // Australian Medicare & US Medicare MBI (labeled)
  if (/medicare|mbi/i.test(text)) {
    AU_MEDICARE_LABELED_RE.lastIndex = 0;
    while ((m = AU_MEDICARE_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'Medicare number detected',
        matchValue: value,
        lookupKey: value.replace(/\D/g, ''),
        labelPrefix: 'MEDICARE',
        userDefined: false,
      });
    }
    US_MBI_LABELED_RE.lastIndex = 0;
    while ((m = US_MBI_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'US Medicare MBI detected',
        matchValue: value,
        lookupKey: value.replace(/-/g, '').toUpperCase(),
        labelPrefix: 'MEDICARE',
        userDefined: false,
      });
    }
  }

  // Ontario OHIP (`4821-773-902-AB`)
  if (text.includes('-')) {
    OHIP_RE.lastIndex = 0;
    while ((m = OHIP_RE.exec(text)) !== null) {
      const value = m[1]!;
      out.push({
        start: m.index,
        end: m.index + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'Ontario OHIP health card number detected',
        matchValue: value,
        lookupKey: value,
        labelPrefix: 'HEALTH_ID',
        userDefined: false,
      });
    }
  }

  // US NPI (labeled + Luhn with 80840 prefix)
  if (/npi/i.test(text)) {
    NPI_LABELED_RE.lastIndex = 0;
    while ((m = NPI_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      if (!passesLuhn(`80840${value}`)) continue;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'US NPI identifier detected',
        matchValue: value,
        lookupKey: value,
        labelPrefix: 'NPI',
        userDefined: false,
      });
    }
  }

  // US DEA (labeled + exact DEA checksum)
  if (/dea/i.test(text)) {
    DEA_LABELED_RE.lastIndex = 0;
    while ((m = DEA_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      if (!passesDeaCheck(value)) continue;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'US DEA number detected',
        matchValue: value,
        lookupKey: value,
        labelPrefix: 'DEA',
        userDefined: false,
      });
    }
  }

  // US ABA Routing number (labeled + 3-7-1 mod-10 checksum)
  if (/aba|routing/i.test(text)) {
    ABA_LABELED_RE.lastIndex = 0;
    while ((m = ABA_LABELED_RE.exec(text)) !== null) {
      const value = m[1]!;
      if (!passesAbaRouting(value)) continue;
      const start = m.index + m[0].length - value.length;
      out.push({
        start,
        end: start + value.length,
        category: 'identifier',
        severity: 'mask',
        reason: 'ABA bank routing number detected',
        matchValue: value,
        lookupKey: value,
        labelPrefix: 'BANK_CODE',
        userDefined: false,
      });
    }
  }
}

const STREET_ADDRESS_RE =
  /(?<![A-Za-z0-9._-])(\d{1,6}[A-Za-z]?\s+(?:(?:N|S|E|W|NE|NW|SE|SW)\.?\s+)?(?:[A-Z][A-Za-z0-9'.-]{1,24}\s+){1,4}(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Court|Ct\.?|Place|Pl\.?|Way|Terrace|Ter\.?|Parkway|Pkwy\.?|Circle|Cir\.?|Trail|Trl\.?|Crescent|Cres\.?|Highway|Hwy\.?)(?:[ \t]+(?:N|S|E|W|NE|NW|SE|SW)\b\.?)?(?:,?[ \t]+(?:Apt\.?|Suite|Ste\.?|Unit|Floor|Fl\.?|#)[ \t.#-]*[A-Za-z0-9-]+)?,[ \t]+[A-Z][A-Za-z .'-]{1,30},[ \t]+[A-Z]{2}(?:[ \t]+(?:\d{5}(?:-\d{4})?|[A-Z]\d[A-Z][ \t]?\d[A-Z]\d))?)(?=$|[\s"'`,;)\]}<>\\])/g;

/** Free-text North American full street addresses (`742 Evergreen Terrace, Apt 4B, Springfield, ON N0L 1J0`). */
export function scanStreetAddresses(text: string, out: TextSpanMatch[]): void {
  if (!text.includes(',') || !/\d/.test(text)) return;
  STREET_ADDRESS_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = STREET_ADDRESS_RE.exec(text)) !== null) {
    const value = m[1]!;
    out.push({
      start: m.index,
      end: m.index + value.length,
      category: 'identifier',
      severity: 'suggest',
      reason: 'Street address detected',
      matchValue: value,
      lookupKey: value,
      labelPrefix: 'ADDRESS',
      userDefined: false,
    });
  }
}

const SALUTATION_NAME_RE =
  /(?:^|\n|\\r\\n|\\n)[ \t]*(?:Hi|Hello|Dear|Hey)[ \t]+([A-Z][\p{L}\p{M}'’-]{1,24}(?:[ \t]+[A-Z][\p{L}\p{M}'’-]{1,24})?)(?=,)/gu;
const GENERIC_SALUTATION_RE =
  /^(?:All|Team|Everyone|Everybody|Folks|There|Support|Admin|User|Customer|Friend|Friends|Sir|Madam|Guest|Member|Partner|Client)$/i;

/** Email / message salutation names: `Hi Jean-Luc, your shipment...` */
export function scanSalutationNames(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('Hi ') && !text.includes('Hello ') && !text.includes('Dear ') && !text.includes('Hey ')) return;
  SALUTATION_NAME_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SALUTATION_NAME_RE.exec(text)) !== null) {
    const name = m[1]!;
    if (name.split(/\s+/).some((w) => GENERIC_SALUTATION_RE.test(w))) continue;
    const start = m.index + m[0].length - name.length;
    out.push({
      start,
      end: start + name.length,
      category: 'identifier',
      severity: 'suggest',
      reason: 'Personal name in greeting detected',
      matchValue: name,
      lookupKey: name,
      labelPrefix: 'NAME',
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
