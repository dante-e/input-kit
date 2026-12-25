import type { CustomFieldRule } from '../types.ts';
import {
  COOKIE_ATTR_NAMES,
  getSensitiveKeyPrefix,
  isSensitiveJsonKey,
  isTypedSecretKey,
  isWeakPasswordKey,
  sensitiveAssignmentKey,
} from './rules.ts';
import {
  NON_SECRET_KV_LITERALS,
  PLACEHOLDER_TOKEN_RE,
  isPlaceholderValue,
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
const BEARER_RE = /\bBearer[ \t]+([A-Za-z0-9._~+/=-]{16,2048})/gi;
const URL_SCHEME_RE = /\b([a-zA-Z][a-zA-Z0-9+.-]{1,15}):\/\//g;
const URL_HOST_RE = /[A-Za-z0-9.\-[\]:]+(?=[/?#\s"'<>`,;)\]}\\]|$)/y;
const MAX_URL_CREDENTIAL = 512;

// The key may be quoted, bracketed, dotted (spring.datasource.password), or underscore-prefixed (_password)
const KV_ASSIGNMENT_RE =
  /(?<![A-Za-z0-9_.-])(_?[A-Za-z][A-Za-z0-9_.-]{1,63})(\\*["'`]|\])?[ \t]*(=>|[:=])[ \t]*/g;
const PROSE_PASSWORD_RE =
  /\b(?:(?:my|the|temporary|temp|default|initial|new|old|root|admin|user|db|database)[ \t]+)?password[ \t]+is[ \t]+["']?([^\s"'`,;]{6,128})["']?/gi;
const YAML_NAME_VALUE_RE =
  /(?:^|\n)[ \t]*-[ \t]*name[ \t]*:[ \t]*["']?([A-Za-z_][A-Za-z0-9_.-]{1,63})["']?[ \t]*\r?\n[ \t]*value[ \t]*:[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`#][^\r\n#]*?))[ \t]*(?:#[^\r\n]*)?(?=\r?\n|$)/g;
const XML_FIELD_RE =
  /<([A-Za-z][\w:.-]{0,63})(?:[ \t][^<>\r\n]{0,200})?>([^<>\r\n]{1,1024})<\/\1>/g;
const CLI_FLAG_RE =
  /(?<![\w-])--([a-zA-Z][a-zA-Z0-9-]{1,40})(?:=|[ \t]+)(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`]+))/g;
const DB_CLIENT_PASSWORD_RE = /\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\r\n|;]{0,200}?[ \t]-p([^\s"'-][^\s"']*)/g;
const CURL_USER_RE = /\bcurl\b[^\r\n|;]{0,400}?[ \t](?:-u|--user)[ \t]*["']?([^\s"':]+:[^\s"']+)/g;
const CURL_COOKIE_RE =
  /\bcurl\b[^\r\n|;]{0,400}?[ \t](?:-b|--cookie)[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`]+))/g;

/** Words that start an expression in code, as in `password = await prompt()`. */
const CODE_WORDS = new Set([
  'await', 'new', 'this', 'self', 'function', 'async', 'typeof', 'return', 'require',
  'yield', 'str', 'bytes', 'optional', 'readonly', 'const', 'let', 'var',
]);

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
  {
    marker: 'npm_',
    re: /(?<![A-Za-z0-9_-])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'npm access token detected',
  },
  {
    marker: 'hf_',
    re: /(?<![A-Za-z0-9_-])hf_[A-Za-z0-9]{30,64}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Hugging Face token detected',
  },
  {
    marker: 'whsec_',
    re: /(?<![A-Za-z0-9_-])whsec_[A-Za-z0-9+/=]{24,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'SECRET',
    reason: 'Webhook signing secret detected',
  },
  {
    marker: 'hooks.slack.com/',
    re: /(?<=hooks\.slack\.com\/(?:services|workflows|triggers)\/)[A-Za-z0-9/_-]{16,200}/g,
    labelPrefix: 'SECRET',
    reason: 'Slack webhook path detected',
  },
  {
    marker: '/api/webhooks/',
    re: /(?<=discord(?:app)?\.com\/api\/webhooks\/)\d{15,22}\/[A-Za-z0-9_-]{20,200}/g,
    labelPrefix: 'SECRET',
    reason: 'Discord webhook path detected',
  },
];

/** The body of a key whose END line was cut off, on real lines or after a written \\n. */
const PRIVATE_KEY_BODY_RE =
  /(?:(?:\r?\n|\\r|\\n)+[ \t]*(?:(?:Proc-Type|DEK-Info|Version|Comment):[^\r\n\\]*|[A-Za-z0-9+/=]{8,}))+/y;

export function scanPrivateKeys(text: string, out: TextSpanMatch[]): void {
  if (!text.includes(PRIVATE_KEY_BEGIN_MARKER)) return;

  const missingEndMarkers = new Set<string>();
  const pushKey = (start: number, end: number, reason: string): void => {
    const value = text.slice(start, end);
    out.push({
      start,
      end,
      category: 'private_key',
      severity: 'mask',
      reason,
      matchValue: value,
      lookupKey: normalizeLookupKey('private_key', value),
      labelPrefix: 'PRIVATE_KEY',
      userDefined: false,
    });
  };
  /** Without an END line, mask the lines that look like key data. */
  const pushTruncated = (start: number, headerEnd: number, keyType: string): number => {
    PRIVATE_KEY_BODY_RE.lastIndex = headerEnd;
    const body = PRIVATE_KEY_BODY_RE.exec(text);
    if (!body) return headerEnd;
    const end = headerEnd + body[0].length;
    pushKey(start, end, `Private key block (${keyType}) without an end line detected`);
    return end;
  };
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
      pos = pushTruncated(start, headerEnd, keyType);
      continue;
    }

    const endIdx = text.indexOf(endMarker, headerEnd);
    if (endIdx === -1) {
      missingEndMarkers.add(endMarker);
      pos = pushTruncated(start, headerEnd, keyType);
      continue;
    }

    const end = endIdx + endMarker.length;
    pushKey(start, end, `Private key block (${keyType}) detected`);
    pos = end;
  }
}

function pushCredential(
  out: TextSpanMatch[],
  start: number,
  value: string,
  labelPrefix: string,
  reason: string,
): void {
  if (value.length === 0 || isPlaceholderValue(value)) return;
  out.push({
    start,
    end: start + value.length,
    category: 'credential',
    severity: 'mask',
    reason,
    matchValue: value,
    lookupKey: normalizeLookupKey('credential', value),
    labelPrefix,
    userDefined: false,
  });
}

/** A bearer token outside a header line, as in a log message or a JSON header list. */
export function scanBearerTokens(text: string, out: TextSpanMatch[]): void {
  BEARER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BEARER_RE.exec(text)) !== null) {
    const token = m[1]!;
    if (!/\d/.test(token)) continue;
    pushCredential(out, m.index + m[0].length - token.length, token, 'CREDENTIAL', 'Bearer token detected');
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
        // Already masked: "Bearer CREDENTIAL_1" in the output is not a leftover.
        if (PLACEHOLDER_TOKEN_RE.test(token)) continue;
        const rest = trimmedRight.slice(schemeMatch[0].length).trim();
        if (rest.length === 0) {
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
      let rawCookies = m[2];
      if (!rawCookies) continue;
      const baseOffset = m.index + m[0].length - rawCookies.length;
      // In `curl -H "Cookie: sid=abc" https://...`, stop at the closing header quote.
      const beforeQuote = m.index > 0 ? text[m.index - 1] : '';
      if (beforeQuote === '"' || beforeQuote === "'") {
        const closeIdx = rawCookies.indexOf(beforeQuote);
        if (closeIdx !== -1) rawCookies = rawCookies.slice(0, closeIdx);
      }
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

/**
 * Finds `user:password@` in a URL. People paste passwords without encoding them, so
 * the password may contain `@`, and for databases also `/`, `?` or `#`.
 */
export function scanUrlCredentials(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('://') || !text.includes('@')) return;
  URL_SCHEME_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_SCHEME_RE.exec(text)) !== null) {
    const start = m.index + m[0].length;
    const tail = text.slice(start, start + MAX_URL_CREDENTIAL);
    const token = /^[^\s"'<>`]*/.exec(tail)![0];
    const authority = /^[^/?#]*/.exec(token)![0];
    let at = lastAtBeforeHost(authority, token);
    if (at === -1 && !authority.includes('@') && !/^https?$/i.test(m[1]!)) {
      // host:5432/db?owner=a@b.com has a port, not a password
      if (!/^[^:]*:\d+$/.test(authority)) at = lastAtBeforeHost(token, token);
    }
    if (at === -1) continue;
    const creds = token.slice(0, at);
    const colon = creds.indexOf(':');
    if (colon === -1 || colon === creds.length - 1) continue;
    pushCredential(out, start, creds, 'CREDENTIAL', 'Embedded credentials in URL detected');
  }
}

/** The last `@` in `part` that is followed by something shaped like a host. */
function lastAtBeforeHost(part: string, token: string): number {
  for (let at = part.lastIndexOf('@'); at > 0; at = part.lastIndexOf('@', at - 1)) {
    URL_HOST_RE.lastIndex = at + 1;
    if (URL_HOST_RE.test(token)) return at;
  }
  return -1;
}

const NEXT_FIELD_RE = /[ \t]*(?:["']?[A-Za-z_][\w.[\]-]{0,63}["']?|[A-Z]\w*(?: [A-Z]\w*){1,3})[ \t]*(?:=|:(?!\/\/))/y;
const MAX_TYPED_VALUE = 256;
const OPENER: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' };

function countChar(text: string, ch: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) if (text[i] === ch) n++;
  return n;
}

/**
 * Decides whether the punctuation at `pos` ends a typed password or belongs to it.
 * Stopping too early masks half of the password and leaves the rest in the output,
 * so this only stops where the text around it shows a real boundary.
 */
function isValueBoundary(text: string, valStart: number, pos: number): boolean {
  if (pos - valStart > MAX_TYPED_VALUE) return true;
  const ch = text[pos]!;
  const next = text[pos + 1];
  const atEnd = next === undefined || next <= ' ';
  const nextIsField = (): boolean => {
    NEXT_FIELD_RE.lastIndex = pos + 1;
    return NEXT_FIELD_RE.test(text);
  };
  // Look back a fixed distance, because some logs are one very long line.
  const windowStart = Math.max(0, valStart - MAX_TYPED_VALUE);
  const lineStart = windowStart + text.slice(windowStart, valStart).lastIndexOf('\n') + 1;

  if (ch === '&') {
    // In a query string every & separates fields.
    const before = text.slice(lineStart, valStart);
    return atEnd || /[?&][\w.[\]-]*=$/.test(before) || nextIsField();
  }
  if (ch === ';' || ch === ',') return atEnd || /["')\]}]/.test(next!) || nextIsField();
  if (ch === '<') return next !== undefined && /[A-Za-z/!]/.test(next);
  if (ch === '"' || ch === "'") {
    return atEnd || /[,;)\]}>]/.test(next!) || countChar(text, ch, lineStart, valStart) % 2 === 1;
  }
  const opener = OPENER[ch]!;
  if (countChar(text, opener, valStart, pos) > countChar(text, ch, valStart, pos)) return false;
  return countChar(text, opener, lineStart, valStart) > countChar(text, ch, lineStart, valStart);
}

function extractAssignedValue(
  text: string,
  start: number,
  separator: string,
  isCustomField: boolean,
  isTyped: boolean,
): {
  valStart: number;
  valEnd: number;
  value: string;
} | null {
  if (start >= text.length) return null;
  const first = text[start];
  // Skip template placeholders and redaction markers: ${API_KEY}, {{SECRET}}, [FILTERED], (sensitive value)
  if (!isCustomField && (first === '$' || first === '{' || first === '[' || first === '(')) {
    const ph = /^(?:\$\{[A-Za-z_][\w.-]*\}|\{\{[^{}\r\n]{1,64}\}\}|\[(?:REDACTED|FILTERED|MASKED|HIDDEN|SECRET|OMITTED)\]|\(sensitive(?: value)?\))/i.exec(
      text.slice(start, start + 80),
    );
    if (ph) return null;
  }
  // JSON inside a string: \"password\": \"value\"
  const escapedQuote = first === '\\' ? /^\\+["']/.exec(text.slice(start, start + 16))?.[0] : undefined;
  if (escapedQuote) {
    const valStart = start + escapedQuote.length;
    const close = text.indexOf(escapedQuote, valStart);
    const value = close === -1 ? '' : text.slice(valStart, close);
    if (value.length === 0 || /[\r\n]/.test(value)) return null;
    return { valStart, valEnd: close, value };
  }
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
      if (ch <= 32 || !isTyped || isValueBoundary(text, start, end)) break;
    }
    end += 1;
  }

  if (end <= start) return null;
  const value = text.slice(start, end);
  // Avoid matching code annotations or obvious non-secret literals
  const lower = value.toLowerCase();
  if (!isCustomField) {
    const word = lower.replace(/[)\]}>;,&:]+$/, '');
    if (NON_SECRET_KV_LITERALS.has(word) || CODE_WORDS.has(word)) return null;
    // `password: {` opens a block
    if (/^[^A-Za-z0-9]{1,2}$/.test(value)) return null;
  }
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
  let m: RegExpExecArray | null;
  if (text.includes('=') || text.includes(':')) {
    KV_ASSIGNMENT_RE.lastIndex = 0;
    while ((m = KV_ASSIGNMENT_RE.exec(text)) !== null) {
    const rawKey = m[1];
    const keyClose = m[2];
    const separator = m[3];
    if (!rawKey || !separator) continue;
    // `token => fetch(token)` is a function. A quoted key or a :symbol is a field.
    if (separator === '=>' && !keyClose && text[m.index - 1] !== ':') continue;
    // "key": value is JSON, which has its own scanner. arr[key] = value is code.
    if (separator === ':' && (keyClose === '"' || keyClose === ']')) continue;
    if (separator === '=' && keyClose === ']') continue;

    // Avoid treating trailing part of a URL or header line as duplicate kv
    const normKey = normalizeFieldKey(rawKey);
    const customRule = customFieldMap.get(normKey);
    const sensitiveKey = sensitiveAssignmentKey(rawKey, normKey);
    if (!customRule && !sensitiveKey) continue;

    // For colon separator, require a space after `:` or quote after `:`? Actually `password:foo` is valid in logs/YAML
    // but avoid matching inside `http://` or timestamps
    const valuePos = m.index + m[0].length;
    const isTyped = !customRule && isTypedSecretKey(sensitiveKey!);
    const extracted = extractAssignedValue(text, valuePos, separator, customRule !== undefined, isTyped);
    if (!extracted) continue;

    const { valStart, valEnd, value } = extracted;
    if (isPlaceholderValue(value)) continue;
    // PWD=/srv/www/app is a working directory path, not a password.
    if (!customRule && normKey === 'pwd' && /^(?:\/|\.\.?\/|~|[A-Za-z]:\\)/.test(value)) continue;
    // PAM service syntax like `pam_unix(passwd:chauthtok)` is not a password assignment.
    if (
      !customRule &&
      normKey === 'passwd' &&
      separator === ':' &&
      m.index >= 4 &&
      /pam_\w+\($/.test(text.slice(Math.max(0, m.index - 24), m.index))
    ) {
      continue;
    }
    // pass=12 is a test count and pass: src/a.test.ts is a file. Leave those to the model.
    if (!customRule && isWeakPasswordKey(rawKey) && !/^(?=.*\d)(?=.*[A-Za-z])[^/]{6,}$/.test(value)) continue;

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

  // Prose passwords: "my password is Hunter2!x9", "temporary password is Blue-Tiger-42"
  if (text.toLowerCase().includes('password is ')) {
    PROSE_PASSWORD_RE.lastIndex = 0;
    while ((m = PROSE_PASSWORD_RE.exec(text)) !== null) {
      const value = m[1]!;
      // Require digit or punctuation/symbol so ordinary prose ("password is invalid") is ignored.
      if (!/[\d!@#$%^&*_+=~-]/.test(value)) continue;
      if (isPlaceholderValue(value) || NON_SECRET_KV_LITERALS.has(value.toLowerCase())) continue;
      const start = m.index + m[0].lastIndexOf(value);
      pushCredential(out, start, value, 'PASSWORD', 'Prose password value detected');
    }
  }

  // YAML list env style: `- name: DB_PASSWORD\n  value: hunter2x`
  if (text.includes('name:') && text.includes('value:')) {
    YAML_NAME_VALUE_RE.lastIndex = 0;
    while ((m = YAML_NAME_VALUE_RE.exec(text)) !== null) {
      const keyName = m[1]!;
      const norm = normalizeFieldKey(keyName);
      const customRule = customFieldMap.get(norm);
      const sensitiveKey = sensitiveAssignmentKey(keyName, norm);
      if (!customRule && !sensitiveKey) continue;
      const value = (m[2] ?? m[3] ?? m[4] ?? '').trim();
      if (!value || isPlaceholderValue(value) || NON_SECRET_KV_LITERALS.has(value.toLowerCase())) continue;
      const valIdx = m[0].lastIndexOf(value);
      if (valIdx < 0) continue;
      const start = m.index + valIdx;
      const labelPrefix = customRule
        ? sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD')
        : getSensitiveKeyPrefix(sensitiveKey!);
      pushCredential(out, start, value, labelPrefix, `YAML env "${keyName}" value detected`);
    }
  }
}

/** <password>value</password> */
export function scanXmlFields(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('</')) return;
  XML_FIELD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = XML_FIELD_RE.exec(text)) !== null) {
    const key = m[1]!.slice(m[1]!.lastIndexOf(':') + 1);
    if (!isSensitiveJsonKey(key)) continue;
    const raw = m[2]!;
    const value = raw.trim();
    const start = m.index + m[0].length - m[1]!.length - 3 - raw.length + raw.indexOf(value);
    pushCredential(out, start, value, getSensitiveKeyPrefix(key), `Sensitive XML field "${key}" detected`);
  }
}

/** Passwords on a command line: --password value, mysql -pvalue, curl -u user:value */
export function scanCommandLineSecrets(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('-')) return;
  let m: RegExpExecArray | null;
  CLI_FLAG_RE.lastIndex = 0;
  while ((m = CLI_FLAG_RE.exec(text)) !== null) {
    const flag = m[1]!;
    const key = sensitiveAssignmentKey(flag, normalizeFieldKey(flag));
    if (!key) continue;
    const quoted = m[2] ?? m[3];
    const value = quoted ?? m[4]!;
    // Skip the next flag, a variable, <a placeholder>, and prose such as "use --password to log in".
    if (quoted === undefined && (/^[-$<[{%]/.test(value) || /^[a-z]+[.,;:]?$/i.test(value))) continue;
    const start = m.index + m[0].length - value.length - (quoted === undefined ? 0 : 1);
    pushCredential(out, start, value, getSensitiveKeyPrefix(key), `Command-line --${flag} value detected`);
  }
  for (const [re, label] of [[DB_CLIENT_PASSWORD_RE, 'PASSWORD'], [CURL_USER_RE, 'CREDENTIAL']] as const) {
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
      const value = m[1]!;
      if (value.startsWith('$')) continue;
      pushCredential(out, m.index + m[0].length - value.length, value, label, 'Command-line password detected');
    }
  }
  if (text.includes('curl')) {
    CURL_COOKIE_RE.lastIndex = 0;
    while ((m = CURL_COOKIE_RE.exec(text)) !== null) {
      const raw = m[1] ?? m[2] ?? m[3];
      if (!raw || raw.startsWith('$')) continue;
      const rawStart = m.index + m[0].lastIndexOf(raw);
      const parts = raw.split(';');
      let partOff = 0;
      for (const part of parts) {
        const eqIdx = part.indexOf('=');
        if (eqIdx !== -1) {
          const name = part.slice(0, eqIdx).trim().toLowerCase();
          if (name.length > 0 && !COOKIE_ATTR_NAMES.has(name)) {
            const rawVal = part.slice(eqIdx + 1);
            const lead = rawVal.length - rawVal.trimStart().length;
            const val = rawVal.trim();
            if (val.length > 0 && !isPlaceholderValue(val)) {
              pushCredential(out, rawStart + partOff + eqIdx + 1 + lead, val, 'COOKIE', 'Command-line cookie value detected');
            }
          }
        }
        partOff += part.length + 1;
      }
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
