import { ID_PREFIX_LABELS, NON_ID_PREFIXES } from './rules.ts';
import { isWordOrDashChar, normalizeLookupKey, type TextSpanMatch } from './shared.ts';

const POSIX_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])\/(?:Users|home)\/[A-Za-z0-9._-]{1,64}(?=$|[/\s"'`,;:)\]}<>])/g;
const WIN_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\s\\/:*?"<>|'`()[\]{},;]+/g;

const PHONE_PATTERNS: ReadonlyArray<RegExp> = [
  /(?<![A-Za-z0-9+])\+\d{1,3}[-.\s](?:\(\d{1,4}\)[-.\s]?)?\d{2,4}[-.\s]\d{3,4}(?:[-.\s]\d{2,4})?(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9+])\+[1-9]\d{9,14}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])\(\d{3}\)[-.\s]?\d{3}[-.\s]\d{4}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9-])\d{3}[-.]\d{3}[-.]\d{4}(?![A-Za-z0-9-])/g,
];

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
