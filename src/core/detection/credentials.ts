import type { CustomFieldRule } from '../types.ts';
import { COOKIE_ATTR_NAMES, getSensitiveKeyPrefix, sensitiveAssignmentKey } from './rules.ts';
import {
  NON_SECRET_KV_LITERALS,
  PLACEHOLDER_TOKEN_RE,
  normalizeFieldKey,
  normalizeLookupKey,
  sanitizeLabelPrefix,
  type TextSpanMatch,
} from './shared.ts';

const PRIVATE_KEY_BEGIN_MARKER = '-----BEGIN ';
const PRIVATE_KEY_HEADER_RE = /^-----BEGIN ([A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?)-----/;

const AUTH_HEADER_RE =
  /\b(?:authorization|proxy-authorization)[ \t]*:[ \t]*["']?([^\r\n"'<>]+)/gi;
const X_API_KEY_HEADER_RE =
  /\bx-api-key[ \t]*:[ \t]*["']?([^\s"',;<>\]}\r\n]+)/gi;
const COOKIE_HEADER_RE =
  /\b(set-cookie|cookie)[ \t]*:[ \t]*([^\r\n]+)/gi;
const URL_CREDENTIAL_RE =
  /\b[a-zA-Z][a-zA-Z0-9+.-]{1,15}:\/\/([^\s/:@?#"'<>]+:[^\s/@?#"'<>]+)@/g;

const KV_ASSIGNMENT_RE =
  /(?<![A-Za-z0-9_.-])([A-Za-z][A-Za-z0-9_-]{1,63})[ \t]*([:=])[ \t]*/g;

const API_KEY_PATTERNS: ReadonlyArray<{
  marker: string;
  re: RegExp;
  labelPrefix: string;
  reason: string;
}> = [
  {
    marker: 'A',
    re: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g,
    labelPrefix: 'API_KEY',
    reason: 'AWS access key ID format detected',
  },
  {
    marker: '_',
    re: /(?<![A-Za-z0-9_-])(?:gh[pousr]_[A-Za-z0-9_]{20,255}|github_pat_[A-Za-z0-9_]{22,255})(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'GitHub token format detected',
  },
  {
    marker: 'sk-',
    re: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,255}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'API secret key format (sk-...) detected',
  },
  {
    marker: 'xox',
    re: /(?<![A-Za-z0-9_-])xox[baprs]-[0-9A-Za-z-]{10,255}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Slack token format detected',
  },
  {
    marker: 'AIza',
    re: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Google API key format detected',
  },
  {
    marker: 'glpat-',
    re: /(?<![A-Za-z0-9_-])glpat-[A-Za-z0-9_-]{20,255}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'GitLab personal access token detected',
  },
  {
    marker: '_',
    re: /(?<![A-Za-z0-9_-])(?:sk|pk|rk)_(?:live|test)_[0-9A-Za-z]{16,255}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Stripe API key format detected',
  },
  {
    marker: 'SG.',
    re: /(?<![A-Za-z0-9_-])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'SendGrid API key format detected',
  },
  {
    marker: 'eyJ',
    re: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'JWT token format detected',
  },
];

export function scanPrivateKeys(text: string, out: TextSpanMatch[]): void {
  if (!text.includes(PRIVATE_KEY_BEGIN_MARKER)) return;

  const missingEndMarkers = new Set<string>();
  let pos = 0;

  while (pos < text.length) {
    const start = text.indexOf(PRIVATE_KEY_BEGIN_MARKER, pos);
    if (start === -1) break;

    const lineSlice = text.slice(start, start + 80);
    const headerMatch = PRIVATE_KEY_HEADER_RE.exec(lineSlice);
    if (!headerMatch || !headerMatch[1]) {
      pos = start + PRIVATE_KEY_BEGIN_MARKER.length;
      continue;
    }

    const keyType = headerMatch[1];
    const headerEnd = start + headerMatch[0].length;
    const endMarker = `-----END ${keyType}-----`;

    if (missingEndMarkers.has(endMarker)) {
      pos = headerEnd;
      continue;
    }

    const endIdx = text.indexOf(endMarker, headerEnd);
    if (endIdx === -1) {
      missingEndMarkers.add(endMarker);
      pos = headerEnd;
      continue;
    }

    const end = endIdx + endMarker.length;
    const value = text.slice(start, end);
    out.push({
      start,
      end,
      category: 'private_key',
      severity: 'mask',
      reason: `Private key block (${keyType}) detected`,
      matchValue: value,
      lookupKey: normalizeLookupKey('private_key', value),
      labelPrefix: 'PRIVATE_KEY',
      userDefined: false,
    });
    pos = end;
  }
}

export function scanAuthHeaders(text: string, out: TextSpanMatch[]): void {
  if (
    text.includes(':') &&
    (text.includes('uthorization') ||
      text.includes('UTHORIZATION') ||
      text.includes('api-key') ||
      text.includes('API-Key') ||
      text.includes('API-KEY') ||
      text.includes('ookie') ||
      text.includes('OOKIE'))
  ) {
    AUTH_HEADER_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = AUTH_HEADER_RE.exec(text)) !== null) {
      const full = m[0];
      const rawVal = m[1];
      if (!rawVal) continue;
      const trimmedRight = rawVal.replace(/[\s,;}]+$/, '');
      if (trimmedRight.length === 0) continue;
      // Skip TypeScript/code type annotations like `authorization: string = ...` or `authorization: string | null`
      if (/^(?:string|number|boolean|unknown|any|object|null|undefined)(?:[\s|=;?,)&]|$)/i.test(trimmedRight)) {
        continue;
      }

      const valOffsetInFull = full.lastIndexOf(rawVal);
      if (valOffsetInFull < 0) continue;
      const valStart = m.index + valOffsetInFull;

      const schemeMatch = /^(bearer|basic|token|digest)[ \t]+([^\s"',;<>\]}]+)/i.exec(trimmedRight);
      if (schemeMatch && schemeMatch[2]) {
        const token = schemeMatch[2];
        const rest = trimmedRight.slice(schemeMatch[0].length).trim();
        if (rest.length === 0 && !PLACEHOLDER_TOKEN_RE.test(token)) {
          const tokenStart = valStart + schemeMatch[0].length - token.length;
          const tokenEnd = tokenStart + token.length;
          const scheme = (schemeMatch[1] ?? '').toLowerCase();
          out.push({
            start: tokenStart,
            end: tokenEnd,
            category: 'credential',
            severity: 'mask',
            reason: `Authorization ${scheme} credential detected`,
            matchValue: token,
            lookupKey: normalizeLookupKey('credential', token),
            labelPrefix: 'CREDENTIAL',
            userDefined: false,
          });
          continue;
        }
      }

      if (!PLACEHOLDER_TOKEN_RE.test(trimmedRight) && !NON_SECRET_KV_LITERALS.has(trimmedRight.toLowerCase())) {
        out.push({
          start: valStart,
          end: valStart + trimmedRight.length,
          category: 'credential',
          severity: 'mask',
          reason: 'Authorization header credential detected',
          matchValue: trimmedRight,
          lookupKey: normalizeLookupKey('credential', trimmedRight),
          labelPrefix: 'CREDENTIAL',
          userDefined: false,
        });
      }
    }

    X_API_KEY_HEADER_RE.lastIndex = 0;
    while ((m = X_API_KEY_HEADER_RE.exec(text)) !== null) {
      const val = m[1];
      if (!val || PLACEHOLDER_TOKEN_RE.test(val) || NON_SECRET_KV_LITERALS.has(val.toLowerCase())) continue;
      const valStart = m.index + m[0].length - val.length;
      out.push({
        start: valStart,
        end: valStart + val.length,
        category: 'credential',
        severity: 'mask',
        reason: 'X-API-Key header value detected',
        matchValue: val,
        lookupKey: normalizeLookupKey('credential', val),
        labelPrefix: 'API_KEY',
        userDefined: false,
      });
    }

    COOKIE_HEADER_RE.lastIndex = 0;
    while ((m = COOKIE_HEADER_RE.exec(text)) !== null) {
      const headerName = (m[1] ?? '').toLowerCase();
      const rawCookies = m[2];
      if (!rawCookies) continue;
      const baseOffset = m.index + m[0].length - rawCookies.length;
      const parts = rawCookies.split(';');
      let partOffset = 0;
      const maxPairs = headerName === 'set-cookie' ? 1 : parts.length;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i] ?? '';
        if (i >= maxPairs) break;
        const eqIdx = part.indexOf('=');
        if (eqIdx !== -1) {
          const name = part.slice(0, eqIdx).trim().toLowerCase();
          if (name.length > 0 && !COOKIE_ATTR_NAMES.has(name)) {
            const rawValue = part.slice(eqIdx + 1);
            const leadingWs = rawValue.length - rawValue.trimStart().length;
            const trimmedValue = rawValue.trim();
            if (
              trimmedValue.length > 0 &&
              trimmedValue !== '""' &&
              trimmedValue !== "''" &&
              !PLACEHOLDER_TOKEN_RE.test(trimmedValue)
            ) {
              const vStart = baseOffset + partOffset + eqIdx + 1 + leadingWs;
              const vEnd = vStart + trimmedValue.length;
              out.push({
                start: vStart,
                end: vEnd,
                category: 'credential',
                severity: 'mask',
                reason: `${headerName === 'set-cookie' ? 'Set-Cookie' : 'Cookie'} value detected`,
                matchValue: trimmedValue,
                lookupKey: normalizeLookupKey('credential', trimmedValue),
                labelPrefix: 'COOKIE',
                userDefined: false,
              });
            }
          }
        }
        partOffset += part.length + 1;
      }
    }
  }
}

export function scanUrlCredentials(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('://') || !text.includes('@')) return;
  URL_CREDENTIAL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_CREDENTIAL_RE.exec(text)) !== null) {
    const creds = m[1];
    if (!creds) continue;
    const start = m.index + m[0].length - creds.length - 1;
    const end = start + creds.length;
    out.push({
      start,
      end,
      category: 'credential',
      severity: 'mask',
      reason: 'Embedded credentials in URL detected',
      matchValue: creds,
      lookupKey: normalizeLookupKey('credential', creds),
      labelPrefix: 'CREDENTIAL',
      userDefined: false,
    });
  }
}

function extractAssignedValue(
  text: string,
  start: number,
  separator: string,
  isCustomField: boolean,
): {
  valStart: number;
  valEnd: number;
  value: string;
} | null {
  if (start >= text.length) return null;
  const first = text[start];
  if (first === '"' || first === "'") {
    const quote = first;
    let i = start + 1;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\' && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (ch === quote) break;
      if (ch === '\n' || ch === '\r') return null;
      i += 1;
    }
    if (i >= text.length || text[i] !== quote) return null;
    const inner = text.slice(start + 1, i);
    if (inner.length === 0) return null;
    return { valStart: start + 1, valEnd: i, value: inner };
  }

  let end = start;
  while (end < text.length) {
    const ch = text.charCodeAt(end);
    // Stop on whitespace, quotes, or delimiters
    if (
      ch <= 32 ||
      ch === 34 || // "
      ch === 39 || // '
      ch === 38 || // &
      ch === 59 || // ;
      ch === 44 || // ,
      ch === 41 || // )
      ch === 93 || // ]
      ch === 125 || // }
      ch === 62 || // >
      ch === 60 // <
    ) {
      break;
    }
    end += 1;
  }

  if (end <= start) return null;
  const value = text.slice(start, end);
  // Avoid matching code annotations or obvious non-secret literals
  const lower = value.toLowerCase();
  if (!isCustomField && NON_SECRET_KV_LITERALS.has(lower)) return null;
  if (isCustomField && (lower === 'null' || lower === 'undefined')) return null;
  if (separator === ':' && (value.startsWith('//') || value.startsWith('='))) return null;
  if (!isCustomField && (value.startsWith('process.env.') || value.startsWith('os.environ'))) return null;
  if (!isCustomField && (value === '***' || value === '****' || value === '...')) return null;
  return { valStart: start, valEnd: end, value };
}

export function scanKeyValueAssignments(
  text: string,
  customFieldMap: Map<string, CustomFieldRule>,
  out: TextSpanMatch[],
): void {
  if (!text.includes('=') && !text.includes(':')) return;

  KV_ASSIGNMENT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = KV_ASSIGNMENT_RE.exec(text)) !== null) {
    const rawKey = m[1];
    const separator = m[2];
    if (!rawKey || !separator) continue;

    // Avoid treating trailing part of a URL or header line as duplicate kv
    const normKey = normalizeFieldKey(rawKey);
    const customRule = customFieldMap.get(normKey);
    const sensitiveKey = sensitiveAssignmentKey(rawKey, normKey);
    if (!customRule && !sensitiveKey) continue;

    // For colon separator, require a space after `:` or quote after `:`? Actually `password:foo` is valid in logs/YAML
    // but avoid matching inside `http://` or timestamps
    const valuePos = m.index + m[0].length;
    const extracted = extractAssignedValue(text, valuePos, separator, customRule !== undefined);
    if (!extracted) continue;

    const { valStart, valEnd, value } = extracted;
    if (PLACEHOLDER_TOKEN_RE.test(value)) continue;

    if (customRule) {
      const labelPrefix = sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD');
      out.push({
        start: valStart,
        end: valEnd,
        category: 'custom_field',
        severity: 'mask',
        reason: `Custom field "${customRule.fieldName}" matched`,
        matchValue: value,
        lookupKey: normalizeLookupKey('custom_field', value),
        labelPrefix,
        userDefined: true,
      });
    } else if (sensitiveKey) {
      const labelPrefix = getSensitiveKeyPrefix(sensitiveKey);
      out.push({
        start: valStart,
        end: valEnd,
        category: 'credential',
        severity: 'mask',
        reason: `Credential assignment "${rawKey}" detected`,
        matchValue: value,
        lookupKey: normalizeLookupKey('credential', value),
        labelPrefix,
        userDefined: false,
      });
    }
  }
}

export function scanApiKeys(text: string, out: TextSpanMatch[]): void {
  for (const pattern of API_KEY_PATTERNS) {
    if (!text.includes(pattern.marker)) continue;
    pattern.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.re.exec(text)) !== null) {
      const value = m[0];
      out.push({
        start: m.index,
        end: m.index + value.length,
        category: 'api_key',
        severity: 'mask',
        reason: pattern.reason,
        matchValue: value,
        lookupKey: normalizeLookupKey('api_key', value),
        labelPrefix: pattern.labelPrefix,
        userDefined: false,
      });
    }
  }
}
