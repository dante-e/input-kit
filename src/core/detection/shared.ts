import type { JsonValueNode } from '../json-cst.ts';
import type { FindingCategory, FindingSeverity, FindingTarget } from '../types.ts';

export interface TextSpanMatch {
  quoteReplacement?: boolean;
  needsReview?: boolean;
  start: number;
  end: number;
  category: FindingCategory;
  severity: FindingSeverity;
  reason: string;
  matchValue: string;
  lookupKey: string;
  labelPrefix: string;
  userDefined: boolean;
}

export interface SearchRegion {
  sourceId: string;
  target: FindingTarget;
  text: string;
  leaf?: JsonValueNode;
}

export const NON_SECRET_KV_LITERALS = new Set([
  'null',
  'undefined',
  'true',
  'false',
  'yes',
  'no',
  'none',
  'nil',
  'string',
  'number',
  'int',
  'float',
  'boolean',
  'object',
  'any',
  'unknown',
  'void',
  'never',
  'redacted',
]);

export const PLACEHOLDER_TOKEN_RE = /^[A-Z][A-Z0-9_]*_\d+$/;

const TEMPLATE_OR_REDACTED_RE =
  /^(?:\$\{[A-Za-z_][\w.-]*\}|\{\{[^{}\r\n]{1,64}\}\}|\[(?:REDACTED|FILTERED|MASKED|HIDDEN|SECRET|OMITTED)\]|\(sensitive(?: value)?\))$/i;

/** Values that are already placeholders, template variables, or redaction markers. */
export function isPlaceholderValue(value: string): boolean {
  return PLACEHOLDER_TOKEN_RE.test(value) || TEMPLATE_OR_REDACTED_RE.test(value);
}

export function normalizeFieldKey(key: string): string {
  return key.toLowerCase().replace(/[\s_-]+/g, '');
}

export function normalizeLookupKey(category: FindingCategory, value: string): string {
  if (category === 'email' || category === 'hostname' || category === 'ip_address') {
    return value.toLowerCase();
  }
  return value;
}

export function sanitizeLabelPrefix(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (cleaned.length === 0) {
    return fallback;
  }
  return /^[A-Z]/.test(cleaned) ? cleaned : `VAL_${cleaned}`;
}

export function isAsciiAlpha(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
}

export function isWordOrDashChar(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    (ch >= 48 && ch <= 57) ||
    ch === 95 ||
    ch === 45
  );
}
