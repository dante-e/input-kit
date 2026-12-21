import { makeDecisionKey } from './review.ts';
import { findIpAddresses } from './ip-parser.ts';
import { parseJsonCst, type JsonValueNode } from './json-cst.ts';
import type {
  CustomFieldRule,
  FindingCategory,
  FindingSeverity,
  FindingTarget,
  JsonSpanInfo,
  RawFinding,
  ReviewRules,
  SourceItem,
} from './types.ts';

interface TextSpanMatch {
  quoteReplacement?: boolean;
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

const SENSITIVE_KEY_EXACT = new Set([
  'password',
  'passwords',
  'passwd',
  'pwd',
  'passphrase',
  'secret',
  'secrets',
  'clientsecret',
  'apisecret',
  'appsecret',
  'sharedsecret',
  'webhooksecret',
  'signingsecret',
  'token',
  'tokens',
  'accesstoken',
  'accesstokens',
  'refreshtoken',
  'refreshtokens',
  'idtoken',
  'idtokens',
  'authtoken',
  'authtokens',
  'sessiontoken',
  'sessiontokens',
  'bearertoken',
  'oauthtoken',
  'csrftoken',
  'xsrftoken',
  'csrf',
  'apikey',
  'apikeys',
  'xapikey',
  'privatekey',
  'privatekeys',
  'privkey',
  'secretkey',
  'secretkeys',
  'accesskey',
  'accesskeys',
  'accesskeyid',
  'awsaccesskeyid',
  'secretaccesskey',
  'awssecretaccesskey',
  'authorization',
  'proxyauthorization',
  'cookie',
  'cookies',
  'setcookie',
  'sessionid',
  'sessionids',
  'sid',
  'ssn',
  'socialsecurity',
  'socialsecuritynumber',
  'creditcard',
  'cardnumber',
  'ccnumber',
  'cvv',
  'cvc',
  'pin',
  'bearer',
  'credential',
  'credentials',
  'jwt',
]);

const SENSITIVE_KEY_SUFFIXES = [
  'password',
  'passwd',
  'passphrase',
  'secret',
  'apikey',
  'apitoken',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'sessiontoken',
  'bearertoken',
  'oauthtoken',
  'csrftoken',
  'xsrftoken',
  'bottoken',
  'privatekey',
  'privkey',
  'secretkey',
  'secretaccesskey',
  'accesskeyid',
  'creditcard',
  'cardnumber',
  'authorization',
  'setcookie',
];

const SENSITIVE_KEY_EXCLUSIONS = new Set([
  'ispassword',
  'haspassword',
  'issecret',
  'hassecret',
  'hastoken',
  'istoken',
]);

const KV_SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'pwd',
  'passphrase',
  'secret',
  'clientsecret',
  'apisecret',
  'appsecret',
  'sharedsecret',
  'webhooksecret',
  'signingsecret',
  'apikey',
  'xapikey',
  'accesskey',
  'accesskeyid',
  'awsaccesskeyid',
  'secretkey',
  'secretaccesskey',
  'awssecretaccesskey',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'authtoken',
  'sessiontoken',
  'bearertoken',
  'oauthtoken',
  'csrftoken',
  'xsrftoken',
  'privatekey',
  'privkey',
  'token',
  'sessionid',
]);

const NON_SECRET_KV_LITERALS = new Set([
  'null',
  'undefined',
  'true',
  'false',
  'none',
  'nil',
  'string',
  'number',
  'boolean',
  'object',
  'any',
  'unknown',
  'void',
  'never',
  'redacted',
]);

const IDENTIFIER_JSON_KEYS: Record<string, string> = {
  orderid: 'ORDER',
  customerid: 'CUSTOMER',
  userid: 'USER',
  accountid: 'ACCOUNT',
  invoiceid: 'INVOICE',
  transactionid: 'TXN',
  txnid: 'TXN',
  requestid: 'REQ',
  reqid: 'REQ',
  sessionid: 'SESSION',
  traceid: 'TRACE',
  correlationid: 'CORRELATION',
  tenantid: 'TENANT',
  organizationid: 'ORG',
  orgid: 'ORG',
  workspaceid: 'WORKSPACE',
  projectid: 'PROJECT',
  memberid: 'MEMBER',
  clientid: 'CLIENT',
  subscriptionid: 'SUBSCRIPTION',
  paymentid: 'PAYMENT',
  deviceid: 'DEVICE',
};

const ID_PREFIX_LABELS: Record<string, string> = {
  ORD: 'ORDER',
  ORDER: 'ORDER',
  USR: 'USER',
  USER: 'USER',
  CUST: 'CUSTOMER',
  CUSTOMER: 'CUSTOMER',
  INV: 'INVOICE',
  INVOICE: 'INVOICE',
  ACCT: 'ACCOUNT',
  ACC: 'ACCOUNT',
  ACCOUNT: 'ACCOUNT',
  TXN: 'TXN',
  TX: 'TXN',
  TRANS: 'TXN',
  REQ: 'REQ',
  REQUEST: 'REQ',
  SES: 'SESSION',
  SESS: 'SESSION',
  SESSION: 'SESSION',
  PAY: 'PAYMENT',
  PMT: 'PAYMENT',
  PAYMENT: 'PAYMENT',
  SUB: 'SUBSCRIPTION',
  SUBS: 'SUBSCRIPTION',
  TKT: 'TICKET',
  TICK: 'TICKET',
  TICKET: 'TICKET',
  REF: 'REF',
  CASE: 'CASE',
};

const NON_ID_PREFIXES = new Set([
  'RFC',
  'ISO',
  'SHA',
  'AES',
  'RSA',
  'MD',
  'UTF',
  'HTTP',
  'HTTPS',
  'ERR',
  'ERROR',
  'WARN',
  'INFO',
  'DEBUG',
  'TRACE',
  'CVE',
  'CWE',
  'POSIX',
  'IEEE',
  'ANSI',
  'ASCII',
  'MIME',
  'TLS',
  'SSL',
  'SSH',
  'TCP',
  'UDP',
  'DNS',
  'SQL',
  'CPU',
  'GPU',
  'RAM',
  'JDK',
  'ES',
  'ECMA',
  'WCAG',
  'GDPR',
  'HIPAA',
  'PCI',
  'SOC',
  'OIDC',
  'SAML',
  'JWT',
  'CORS',
  'CSRF',
  'XSS',
  'NODE',
  'PHP',
  'PY',
  'PORT',
  'CODE',
  'LINE',
  'VER',
  'REV',
  'PR',
  'WIN',
  'MAC',
  'IOS',
]);

const INTERNAL_HOST_TLDS = new Set([
  'internal',
  'local',
  'corp',
  'lan',
  'home',
  'intranet',
  'private',
  'localdomain',
  'consul',
  'nomad',
  'svc',
  'cluster',
]);

const PUBLIC_HOST_TLDS = new Set([
  'com',
  'net',
  'org',
  'io',
  'dev',
  'app',
  'co',
  'ai',
  'cloud',
  'tech',
  'info',
  'biz',
  'edu',
  'gov',
  'mil',
  'us',
  'uk',
  'de',
  'fr',
  'ca',
  'au',
  'jp',
  'nl',
  'eu',
  'me',
  'xyz',
  'site',
  'online',
  'store',
  'shop',
  'api',
]);

const MULTI_LABEL_CLOUD_SUFFIXES = [
  'amazonaws.com',
  'cloudfront.net',
  'googleusercontent.com',
  'appspot.com',
  'run.app',
  'azurewebsites.net',
  'windows.net',
  'cloudapp.net',
  'digitaloceanspaces.com',
  'herokuapp.com',
  'vercel.app',
  'netlify.app',
  'workers.dev',
  'fly.dev',
  'ondigitalocean.app',
  'svc.cluster.local',
  'cluster.local',
  'k8s.local',
];

const FILE_EXTENSION_TLDS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'html',
  'htm',
  'css',
  'scss',
  'sass',
  'less',
  'md',
  'mdx',
  'txt',
  'log',
  'csv',
  'tsv',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'cfg',
  'conf',
  'env',
  'pem',
  'key',
  'crt',
  'cer',
  'p12',
  'pfx',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'bat',
  'cmd',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'cs',
  'cpp',
  'cc',
  'c',
  'h',
  'hpp',
  'sql',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'ico',
  'webp',
  'pdf',
  'zip',
  'tar',
  'gz',
  'map',
  'lock',
  'wasm',
  'bak',
  'tmp',
  'swp',
]);

const HOST_CONTEXT_KEYS = new Set([
  'host',
  'hostname',
  'server',
  'upstream',
  'broker',
  'endpoint',
  'fqdn',
  'domain',
  'dbhost',
  'redishost',
  'smtphost',
  'proxyhost',
]);

const COOKIE_ATTR_NAMES = new Set([
  'path',
  'domain',
  'expires',
  'max-age',
  'samesite',
  'priority',
  'httponly',
  'secure',
  'partitioned',
]);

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

const POSIX_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])\/(?:Users|home)\/[A-Za-z0-9._-]{1,64}(?=$|[/\s"'`,;:)\]}<>])/g;
const WIN_USER_DIR_RE =
  /(?<![A-Za-z0-9._-])[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\s\\/:*?"<>|'`()[\]{},;]+/g;

const HOSTNAME_RE =
  /(?<![A-Za-z0-9@._-])([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)(?![A-Za-z0-9._-])/g;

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

const PLACEHOLDER_TOKEN_RE = /^[A-Z][A-Z0-9_]*_\d+$/;

export function normalizeFieldKey(key: string): string {
  return key.toLowerCase().replace(/[\s_-]+/g, '');
}

export function isSensitiveJsonKey(key: string): boolean {
  const norm = normalizeFieldKey(key);
  if (norm.length === 0 || SENSITIVE_KEY_EXCLUSIONS.has(norm)) {
    return false;
  }
  if (SENSITIVE_KEY_EXACT.has(norm)) {
    return true;
  }
  for (const suffix of SENSITIVE_KEY_SUFFIXES) {
    if (norm.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

export function normalizeLookupKey(category: FindingCategory, value: string): string {
  if (category === 'email' || category === 'hostname' || category === 'ip_address') {
    return value.toLowerCase();
  }
  return value;
}

function sanitizeLabelPrefix(raw: string, fallback: string): string {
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

function getSensitiveKeyPrefix(key: string): string {
  const norm = normalizeFieldKey(key);
  if (norm.includes('privatekey') || norm.includes('privkey')) return 'PRIVATE_KEY';
  if (norm.includes('password') || norm.includes('passwd') || norm === 'pwd' || norm.includes('passphrase')) {
    return 'PASSWORD';
  }
  if (norm.includes('apikey') || norm.includes('accesskey') || norm.includes('xapikey')) {
    return 'API_KEY';
  }
  if (norm.includes('cookie')) return 'COOKIE';
  if (norm.includes('session')) return 'SESSION';
  if (norm.includes('token') || norm === 'jwt') return 'TOKEN';
  if (norm.includes('ssn') || norm.includes('socialsecurity')) return 'SSN';
  if (norm.includes('creditcard') || norm.includes('cardnumber') || norm.includes('ccnumber')) return 'CARD';
  if (norm === 'cvv' || norm === 'cvc') return 'CVV';
  if (norm === 'pin') return 'PIN';
  if (norm.includes('authorization') || norm.includes('credential') || norm === 'bearer') return 'CREDENTIAL';
  return 'SECRET';
}

function getIdentifierKeyPrefix(key: string): string | undefined {
  return IDENTIFIER_JSON_KEYS[normalizeFieldKey(key)];
}

function isEmailLocalChar(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) || // A-Z
    (ch >= 97 && ch <= 122) || // a-z
    (ch >= 48 && ch <= 57) || // 0-9
    ch === 46 || // .
    ch === 95 || // _
    ch === 37 || // %
    ch === 43 || // +
    ch === 45 // -
  );
}

function isEmailDomainChar(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    (ch >= 48 && ch <= 57) ||
    ch === 46 || // .
    ch === 45 // -
  );
}

function isAsciiAlpha(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
}

function isWordOrDashChar(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    (ch >= 48 && ch <= 57) ||
    ch === 95 ||
    ch === 45
  );
}

function scanPrivateKeys(text: string, out: TextSpanMatch[]): void {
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

function scanAuthHeaders(text: string, out: TextSpanMatch[]): void {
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

function scanUrlCredentials(text: string, out: TextSpanMatch[]): void {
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

function sensitiveAssignmentKey(rawKey: string, normalized: string): string | undefined {
  if (KV_SENSITIVE_KEYS.has(normalized)) return normalized;

  // Check boundaries before normalization removes them (e.g. SERVICE_API_KEY).
  for (let i = 0; i < rawKey.length; i++) {
    if (rawKey[i] !== '_' && rawKey[i] !== '-') continue;
    const suffix = normalizeFieldKey(rawKey.slice(i + 1));
    if (KV_SENSITIVE_KEYS.has(suffix)) return suffix;
  }
  return undefined;
}

function scanKeyValueAssignments(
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

function scanApiKeys(text: string, out: TextSpanMatch[]): void {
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

function scanEmails(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('@')) return;

  let pos = 0;
  while (pos < text.length) {
    const at = text.indexOf('@', pos);
    if (at === -1) break;

    // Expand local part backwards (RFC max 64 chars)
    let localStart = at;
    while (localStart > 0 && at - localStart < 64 && isEmailLocalChar(text.charCodeAt(localStart - 1))) {
      localStart -= 1;
    }
    while (localStart < at && text.charCodeAt(localStart) === 46) {
      localStart += 1;
    }

    // Expand domain part forwards (RFC max 253 chars)
    let domainEnd = at + 1;
    while (
      domainEnd < text.length &&
      domainEnd - (at + 1) < 253 &&
      isEmailDomainChar(text.charCodeAt(domainEnd))
    ) {
      domainEnd += 1;
    }
    while (domainEnd > at + 1 && text.charCodeAt(domainEnd - 1) === 46) {
      domainEnd -= 1;
    }

    pos = at + 1;

    if (localStart >= at || domainEnd <= at + 1) continue;
    // Reject if preceded by an extra '@' or local part ends in '.'
    if (localStart > 0 && text.charCodeAt(localStart - 1) === 64) continue;
    if (text.charCodeAt(at - 1) === 46) continue;
    if (domainEnd < text.length && text.charCodeAt(domainEnd) === 64) continue;

    // Reject URL embedded credentials (e.g. postgres://user:pass@host) so URL
    // credential detection masks `user:pass` instead of leaking `user:`.
    if (localStart > 0 && text.charCodeAt(localStart - 1) === 58 /* : */) {
      const lookback = text.slice(Math.max(0, localStart - 128), localStart);
      if (/[a-zA-Z][a-zA-Z0-9+.-]{1,15}:\/\/[^\s/:@?#"'<>]+:$/.test(lookback)) {
        continue;
      }
    }

    let domain = text.slice(at + 1, domainEnd);
    const local = text.slice(localStart, at);
    if (local.includes('..') || domain.includes('..') || domain.startsWith('.') || domain.startsWith('-')) {
      continue;
    }

    // Strip trailing file extensions when email appears inside a filename like `maya@example.com.log`
    let labels = domain.split('.');
    while (labels.length >= 3) {
      const last = (labels[labels.length - 1] ?? '').toLowerCase();
      if (FILE_EXTENSION_TLDS.has(last)) {
        domainEnd -= last.length + 1;
        labels.pop();
        domain = labels.join('.');
      } else {
        break;
      }
    }

    // Also strip hyphenated filename suffixes after a known TLD (e.g. `maya@example.com-trace.log`)
    if (labels.length >= 2) {
      const lastLabel = labels[labels.length - 1] ?? '';
      const dashIdx = lastLabel.indexOf('-');
      if (dashIdx >= 2) {
        const candidateTld = lastLabel.slice(0, dashIdx).toLowerCase();
        if (PUBLIC_HOST_TLDS.has(candidateTld)) {
          domainEnd -= lastLabel.length - dashIdx;
          labels[labels.length - 1] = lastLabel.slice(0, dashIdx);
          domain = labels.join('.');
        }
      }
    }

    if (labels.length < 2) continue;
    const tld = labels[labels.length - 1] ?? '';
    if (tld.length < 2 || tld.length > 24) continue;
    let tldAlpha = true;
    for (let i = 0; i < tld.length; i++) {
      if (!isAsciiAlpha(tld.charCodeAt(i))) {
        tldAlpha = false;
        break;
      }
    }
    if (!tldAlpha) continue;

    // Ensure final character is valid domain char (not hyphen)
    if (domain.endsWith('-')) continue;

    const value = text.slice(localStart, domainEnd);
    out.push({
      start: localStart,
      end: domainEnd,
      category: 'email',
      severity: 'mask',
      reason: 'Email address detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('email', value),
      labelPrefix: 'EMAIL',
      userDefined: false,
    });
    pos = domainEnd;
  }
}

function scanIps(text: string, out: TextSpanMatch[]): void {
  const ips = findIpAddresses(text);
  for (const ip of ips) {
    out.push({
      start: ip.start,
      end: ip.end,
      category: 'ip_address',
      severity: 'suggest',
      reason: `IPv${ip.version} address detected`,
      matchValue: ip.value,
      lookupKey: normalizeLookupKey('ip_address', ip.value),
      labelPrefix: 'IP',
      userDefined: false,
    });
  }
}

function scanUserDirs(text: string, out: TextSpanMatch[]): void {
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

function isInHostContext(text: string, start: number): boolean {
  // Preceded by URL scheme://
  if (start >= 3 && text.slice(start - 3, start) === '://') return true;
  // Preceded by userinfo@ in URL
  if (start > 0 && text[start - 1] === '@') {
    const windowStart = Math.max(0, start - 120);
    if (text.slice(windowStart, start).includes('://')) return true;
  }
  // Preceded by host= / hostname= / server= / etc.
  const lookbackStart = Math.max(0, start - 32);
  const before = text.slice(lookbackStart, start);
  const ctxMatch = /([A-Za-z][A-Za-z0-9_-]{1,20})[ \t]*[:=][ \t]*["']?$/.exec(before);
  if (ctxMatch && ctxMatch[1]) {
    if (HOST_CONTEXT_KEYS.has(normalizeFieldKey(ctxMatch[1]))) return true;
  }
  return false;
}

function scanHostnames(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('.')) return;

  HOSTNAME_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HOSTNAME_RE.exec(text)) !== null) {
    const value = m[1];
    if (!value) continue;
    const start = m.index;
    const end = start + value.length;

    // Exclude email domains (preceded by '@' without URL context)
    const inUrl = start >= 3 && text.slice(start - 3, start) === '://';
    if (!inUrl && start > 0 && text[start - 1] === '@') continue;

    const lower = value.toLowerCase();
    const labels = lower.split('.');
    if (labels.length < 2) continue;

    const tld = labels[labels.length - 1] ?? '';
    if (tld.length < 2 || tld.length > 24 || FILE_EXTENSION_TLDS.has(tld)) continue;

    // Must have an alphabetic TLD
    let tldIsAlpha = true;
    for (let i = 0; i < tld.length; i++) {
      if (!isAsciiAlpha(tld.charCodeAt(i))) {
        tldIsAlpha = false;
        break;
      }
    }
    if (!tldIsAlpha) continue;

    const hasCloudSuffix = MULTI_LABEL_CLOUD_SUFFIXES.some(
      (suffix) => lower === suffix || lower.endsWith(`.${suffix}`),
    );
    const isInternal = INTERNAL_HOST_TLDS.has(tld);
    const isPublic = PUBLIC_HOST_TLDS.has(tld);
    const inHostCtx = isInHostContext(text, start);

    const matched =
      hasCloudSuffix ||
      isInternal ||
      inHostCtx ||
      (isPublic && (labels.length >= 3 || inUrl));

    if (!matched) continue;

    out.push({
      start,
      end,
      category: 'hostname',
      severity: 'suggest',
      reason: 'Hostname or internal domain detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('hostname', value),
      labelPrefix: 'HOST',
      userDefined: false,
    });
  }
}

function countDigits(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch >= 48 && ch <= 57) count += 1;
  }
  return count;
}

function scanPhoneNumbers(text: string, out: TextSpanMatch[]): void {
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

function scanIdentifiers(text: string, out: TextSpanMatch[]): void {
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

function scanCustomLiterals(text: string, rules: ReviewRules, out: TextSpanMatch[]): void {
  for (const rule of rules.customLiterals) {
    const literal = rule.literal;
    if (literal.length === 0) continue;
    const labelPrefix = sanitizeLabelPrefix(rule.labelPrefix, 'VALUE');
    let pos = 0;
    while (pos <= text.length - literal.length) {
      const idx = text.indexOf(literal, pos);
      if (idx === -1) break;
      out.push({
        start: idx,
        end: idx + literal.length,
        category: 'custom_literal',
        severity: 'mask',
        reason: `Custom literal rule matched`,
        matchValue: literal,
        lookupKey: normalizeLookupKey('custom_literal', literal),
        labelPrefix,
        userDefined: true,
      });
      pos = idx + literal.length;
    }
  }
}

function buildCustomFieldMap(rules: ReviewRules): Map<string, CustomFieldRule> {
  const map = new Map<string, CustomFieldRule>();
  for (const rule of rules.customFields) {
    const norm = normalizeFieldKey(rule.fieldName);
    if (norm.length > 0 && !map.has(norm)) {
      map.set(norm, rule);
    }
  }
  return map;
}

// Scan field spans directly so prefixes, adjacent records and whitespace survive.
// Consume escaped characters in pairs so an escaped quote cannot end a value.
function scanEmbeddedJsonFields(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('"') || !text.includes(':')) return;
  const field = /(?<!\\)"((?:[^"\\\r\n]|\\[^\r\n])*)"\s*:\s*/g;
  const scalar = /"(?:[^"\\\r\n]|\\[^\r\n])*"|(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false)(?=[\s,}\]]|$)/y;
  let match: RegExpExecArray | null;
  while ((match = field.exec(text)) !== null) {
    let key = match[1]!;
    if (key.includes('\\')) {
      const parsed = parseJsonCst('"' + key + '"');
      if (!parsed.valid) continue;
      key = parsed.leaves[0]!.decodedValue;
    }
    if (!isSensitiveJsonKey(key)) continue;
    scalar.lastIndex = field.lastIndex;
    const value = scalar.exec(text);
    if (!value) continue;
    field.lastIndex = scalar.lastIndex;
    const parsed = parseJsonCst(value[0]);
    if (!parsed.valid) continue;
    const leaf = parsed.leaves[0]!;
    if (!leaf.decodedValue) continue;
    const inset = leaf.type === 'string' ? 1 : 0;
    out.push({
      quoteReplacement: inset === 0,
      start: value.index + inset,
      end: scalar.lastIndex - inset,
      category: 'json_secret',
      severity: 'mask',
      reason: 'Sensitive JSON key "' + key + '" detected',
      matchValue: leaf.decodedValue,
      lookupKey: normalizeLookupKey('json_secret', leaf.decodedValue),
      labelPrefix: getSensitiveKeyPrefix(key),
      userDefined: false,
    });
  }
}

function runTextDetectors(
  text: string,
  rules: ReviewRules,
  customFieldMap: Map<string, CustomFieldRule>,
): TextSpanMatch[] {
  const matches: TextSpanMatch[] = [];
  if (text.length === 0) return matches;

  scanPrivateKeys(text, matches);
  scanAuthHeaders(text, matches);
  scanUrlCredentials(text, matches);
  scanKeyValueAssignments(text, customFieldMap, matches);
  scanApiKeys(text, matches);
  scanEmails(text, matches);
  scanIps(text, matches);
  scanUserDirs(text, matches);
  scanHostnames(text, matches);
  scanPhoneNumbers(text, matches);
  scanIdentifiers(text, matches);
  scanCustomLiterals(text, rules, matches);

  return matches;
}

function makeRawFindingFromJsonLeaf(
  id: string,
  sourceId: string,
  target: FindingTarget,
  leaf: JsonValueNode,
  match: TextSpanMatch,
): RawFinding {
  const isWholeValue = match.start === 0 && match.end === leaf.decodedValue.length;
  const start = isWholeValue
    ? leaf.rawStart
    : Math.min(leaf.rawEnd, Math.max(leaf.rawStart, leaf.rawStart + 1 + match.start));
  const end = isWholeValue
    ? leaf.rawEnd
    : Math.min(leaf.rawEnd, Math.max(start, leaf.rawStart + 1 + match.end));

  const jsonInfo: JsonSpanInfo = {
    rawStart: leaf.rawStart,
    rawEnd: leaf.rawEnd,
    valueType: leaf.type,
    decodedValue: leaf.decodedValue,
    innerStart: match.start,
    innerEnd: match.end,
    keyName: leaf.keyName,
  };

  return {
    id,
    sourceId,
    target,
    start,
    end,
    category: match.category,
    severity: match.severity,
    reason: match.reason,
    matchValue: match.matchValue,
    lookupKey: match.lookupKey,
    labelPrefix: match.labelPrefix,
    userDefined: match.userDefined,
    jsonInfo,
  };
}

export function detectTextFindings(params: {
  sourceId: string;
  target: FindingTarget;
  text: string;
  jsonValid: boolean;
  rules: ReviewRules;
  onRegion?: (text: string, leaf?: JsonValueNode) => void;
}): RawFinding[] {
  const { sourceId, target, text, jsonValid, rules } = params;
  if (text.length === 0) return [];

  const findings: RawFinding[] = [];
  const customFieldMap = buildCustomFieldMap(rules);
  let seq = 0;
  const nextId = (): string => `${sourceId}:${target}:${seq++}`;

  if (jsonValid && target === 'content') {
    const parsed = parseJsonCst(text);
    if (parsed.valid) {
      for (const leaf of parsed.leaves) {
        if (leaf.type === 'null') continue;
        if (leaf.type === 'string' && leaf.decodedValue.length === 0) continue;

        params.onRegion?.(leaf.decodedValue, leaf);
        const normKey = leaf.keyName !== undefined ? normalizeFieldKey(leaf.keyName) : '';
        const wholeJsonInfo: JsonSpanInfo = {
          rawStart: leaf.rawStart,
          rawEnd: leaf.rawEnd,
          valueType: leaf.type,
          decodedValue: leaf.decodedValue,
          keyName: leaf.keyName,
        };

        // 1. Custom field rule on JSON key
        const customRule = normKey.length > 0 ? customFieldMap.get(normKey) : undefined;
        if (customRule) {
          findings.push({
            id: nextId(),
            sourceId,
            target,
            start: leaf.rawStart,
            end: leaf.rawEnd,
            category: 'custom_field',
            severity: 'mask',
            reason: `Custom JSON field "${customRule.fieldName}" matched`,
            matchValue: leaf.decodedValue,
            lookupKey: normalizeLookupKey('custom_field', leaf.decodedValue),
            labelPrefix: sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD'),
            userDefined: true,
            jsonInfo: wholeJsonInfo,
          });
        }

        // 2. Built-in sensitive JSON key
        if (leaf.keyName !== undefined && isSensitiveJsonKey(leaf.keyName)) {
          findings.push({
            id: nextId(),
            sourceId,
            target,
            start: leaf.rawStart,
            end: leaf.rawEnd,
            category: 'json_secret',
            severity: 'mask',
            reason: `Sensitive JSON key "${leaf.keyName}" detected`,
            matchValue: leaf.decodedValue,
            lookupKey: normalizeLookupKey('json_secret', leaf.decodedValue),
            labelPrefix: getSensitiveKeyPrefix(leaf.keyName),
            userDefined: false,
            jsonInfo: wholeJsonInfo,
          });
        }

        // 3. Identifier JSON key (suggest only)
        const idPrefix = leaf.keyName !== undefined ? getIdentifierKeyPrefix(leaf.keyName) : undefined;
        if (
          idPrefix &&
          (leaf.type === 'string' || leaf.type === 'number') &&
          !PLACEHOLDER_TOKEN_RE.test(leaf.decodedValue)
        ) {
          findings.push({
            id: nextId(),
            sourceId,
            target,
            start: leaf.rawStart,
            end: leaf.rawEnd,
            category: 'identifier',
            severity: 'suggest',
            reason: `Identifier JSON key "${leaf.keyName}" detected`,
            matchValue: leaf.decodedValue,
            lookupKey: normalizeLookupKey('identifier', leaf.decodedValue),
            labelPrefix: idPrefix,
            userDefined: false,
            jsonInfo: wholeJsonInfo,
          });
        }

        // 4. Scan decoded JSON string value with all text & custom literal detectors
        if (leaf.type === 'string') {
          const innerMatches = runTextDetectors(leaf.decodedValue, rules, customFieldMap);
          for (const match of innerMatches) {
            findings.push(makeRawFindingFromJsonLeaf(nextId(), sourceId, target, leaf, match));
          }
        }
      }
      return findings;
    }
  }

  params.onRegion?.(text);
  const matches = runTextDetectors(text, rules, customFieldMap);
  if (target === 'content') scanEmbeddedJsonFields(text, matches);
  for (const match of matches) {
    findings.push({
      id: nextId(),
      sourceId,
      target,
      quoteReplacement: match.quoteReplacement,
      start: match.start,
      end: match.end,
      category: match.category,
      severity: match.severity,
      reason: match.reason,
      matchValue: match.matchValue,
      lookupKey: match.lookupKey,
      labelPrefix: match.labelPrefix,
      userDefined: match.userDefined,
    });
  }

  return findings;
}

interface SearchRegion {
  sourceId: string;
  target: FindingTarget;
  text: string;
  leaf?: JsonValueNode;
}

function isAmbiguous(value: string): boolean {
  return value.length < 6 || NON_SECRET_KV_LITERALS.has(value.toLowerCase()) ||
    /^(password|secret|default|welcome|example|testing|changeme|admin|public|private|access|token|123456)$/i.test(value);
}

export function detectAllFindings(sources: SourceItem[], rules: ReviewRules): RawFinding[] {
  const all: RawFinding[] = [];
  const regions: SearchRegion[] = [];
  for (const source of sources) {
    if (source.excluded) continue;
    for (const target of ['content', 'name'] as const) {
      const findings = detectTextFindings({
        sourceId: source.id,
        target,
        text: source[target],
        jsonValid: target === 'content' && source.jsonValid,
        rules,
        onRegion: (text, leaf) => regions.push({ sourceId: source.id, target, text, leaf }),
      });
      for (const finding of findings) all.push(finding);
    }
  }

  addRepeatedCredentials(all, regions, rules);
  return all;
}

function addRepeatedCredentials(all: RawFinding[], regions: SearchRegion[], rules: ReviewRules): void {
  // Build from this run only. A stable choice of seed keeps labels independent
  // of source order when multiple detectors recognize the same literal.
  const categories = new Set<FindingCategory>(['credential', 'json_secret', 'api_key', 'private_key']);
  const seeds = new Map<string, RawFinding>();
  const originals = new Set<string>();
  const location = (f: RawFinding) => JSON.stringify([
    f.sourceId, f.target, f.jsonInfo?.rawStart,
    f.jsonInfo?.innerStart ?? (f.jsonInfo ? 0 : f.start), f.matchValue.length,
  ]);
  for (const f of all) {
    if (!categories.has(f.category)) continue;
    const value = f.matchValue;
    if (!value.trim() || PLACEHOLDER_TOKEN_RE.test(value)) continue;
    originals.add(location(f));
    const prev = seeds.get(value);
    if (!prev || f.labelPrefix < prev.labelPrefix ||
        (f.labelPrefix === prev.labelPrefix && f.category < prev.category)) seeds.set(value, f);
  }
  if (!seeds.size) return;
  for (const f of all) {
    const seed = seeds.get(f.matchValue);
    if (seed && categories.has(f.category)) {
      f.labelPrefix = seed.labelPrefix;
    }
  }

  // Bound the number of prefix lengths even for large sets of distinct secrets.
  // Confirm the complete literal before emitting a match.
  const byLength = new Map<number, Map<string, RawFinding[]>>();
  for (const [value, seed] of seeds) {
    const decision = rules.valueDecisions[makeDecisionKey(seed.category, value)]
      ?? rules.categoryDecisions[seed.category];
    if (decision === 'keep') continue;
    const prefix = value.slice(0, 12);
    const index = byLength.get(prefix.length) ?? new Map<string, RawFinding[]>();
    const bucket = index.get(prefix) ?? [];
    bucket.push(seed);
    index.set(prefix, bucket);
    byLength.set(prefix.length, index);
  }

  for (const { sourceId, target, text, leaf } of regions) {
    for (const [length, index] of byLength) {
      for (let start = 0; start <= text.length - length; start++) {
        const candidates = index.get(text.slice(start, start + length));
        if (!candidates) continue;
        for (const seed of candidates) {
          const value = seed.matchValue;
          if (!text.startsWith(value, start)) continue;
          if (leaf && leaf.type !== 'string' && value !== text) continue;
          const ambiguous = isAmbiguous(value);
          const end = start + value.length;
          // Avoid turning every letter or digit inside unrelated words into a suggestion.
          if (ambiguous && (/\w/.test(text.charAt(start - 1)) || /\w/.test(text.charAt(end)))) continue;
          const match: TextSpanMatch = {
            start, end, matchValue: value, lookupKey: value, labelPrefix: seed.labelPrefix,
            category: ambiguous ? 'possible_credential' : seed.category,
            severity: ambiguous ? 'suggest' : 'mask',
            reason: 'Exact copy of a detected credential', userDefined: false,
          };
          const id = 'repeat:' + all.length;
          const finding = leaf
            ? makeRawFindingFromJsonLeaf(id, sourceId, target, leaf, match)
            : { ...match, id, sourceId, target };
          if (!originals.has(location(finding))) all.push(finding);
        }
      }
    }
  }
}
