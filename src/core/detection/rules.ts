import { stripAnsiForScan } from '../cleanup.ts';
import type { CustomFieldRule, ReviewRules } from '../types.ts';
import {
  normalizeFieldKey,
  normalizeLookupKey,
  sanitizeLabelPrefix,
  type TextSpanMatch,
} from './shared.ts';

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
  'ssn',
  'socialsecuritynumber',
  'cardnumber',
  'creditcard',
  'creditcardnumber',
  'ccnumber',
  'cvv',
  'cvc',
]);

/** DB_PASS is a password. low_pass and test_pass are not, so the prefix has to be a known one. */
const PASS_KEY_RE =
  /(?:^|[_-])(?:db|database|sql|mysql|postgres|pg|mongo|redis|rabbitmq|amqp|ldap|smtp|imap|mail|email|ftp|sftp|ssh|sudo|admin|root|user|login|auth|basic|http|proxy|app|api|wp)[_-]?pass$/i;
/** "pass" and "pw" alone also count test results and more, so the value has to look like a password. */
const WEAK_PASS_KEY_RE = /^(?:pass|pw)$/i;

/** Keys whose values people type, so they can contain any punctuation. Tokens and IDs cannot. */
export function isTypedSecretKey(sensitiveKey: string): boolean {
  return /pass|pwd|secret$/.test(sensitiveKey);
}

export function isWeakPasswordKey(rawKey: string): boolean {
  return WEAK_PASS_KEY_RE.test(rawKey);
}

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

export const ID_PREFIX_LABELS: Record<string, string> = {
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

export const NON_ID_PREFIXES = new Set([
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
  'ORA',
  'BEA',
  'WFLY',
  'KFK',
  'CWWK',
  'JBAS',
  'PLT',
  'HHH',
  'RTX',
  'GTX',
  'KB',
  'AMD',
  'RX',
]);

export const INTERNAL_HOST_TLDS = new Set([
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

export const PUBLIC_HOST_TLDS = new Set([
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

export const MULTI_LABEL_CLOUD_SUFFIXES = [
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

export const FILE_EXTENSION_TLDS = new Set([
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

export const HOST_CONTEXT_KEYS = new Set([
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

export const COOKIE_ATTR_NAMES = new Set([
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

export function getSensitiveKeyPrefix(key: string): string {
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

export function getIdentifierKeyPrefix(key: string): string | undefined {
  return IDENTIFIER_JSON_KEYS[normalizeFieldKey(key)];
}

export function sensitiveAssignmentKey(rawKey: string, normalized: string): string | undefined {
  if (KV_SENSITIVE_KEYS.has(normalized)) return normalized;
  if (PASS_KEY_RE.test(rawKey) || WEAK_PASS_KEY_RE.test(rawKey)) return 'password';

  // Check boundaries before normalization removes them (e.g. SERVICE_API_KEY, spring.datasource.password, _password).
  for (let i = 0; i < rawKey.length; i++) {
    const ch = rawKey[i];
    if (ch !== '_' && ch !== '-' && ch !== '.') continue;
    const rawSuffix = rawKey.slice(i + 1);
    const suffix = normalizeFieldKey(rawSuffix);
    if (KV_SENSITIVE_KEYS.has(suffix)) return suffix;
    if (PASS_KEY_RE.test(rawSuffix)) return 'password';
  }
  // The same for camelCase: dbPassword, stripeApiKey. A bare Token is too common in code.
  for (let i = 1; i < rawKey.length; i++) {
    if (!/[A-Z]/.test(rawKey[i]!) || !/[a-z0-9]/.test(rawKey[i - 1]!)) continue;
    const suffix = normalizeFieldKey(rawKey.slice(i));
    if (suffix !== 'token' && KV_SENSITIVE_KEYS.has(suffix)) return suffix;
  }
  return undefined;
}

export function buildCustomFieldMap(rules: ReviewRules): Map<string, CustomFieldRule> {
  const map = new Map<string, CustomFieldRule>();
  for (const rule of rules.customFields) {
    const norm = normalizeFieldKey(rule.fieldName);
    if (norm.length > 0 && !map.has(norm)) {
      map.set(norm, rule);
    }
  }
  return map;
}

export function scanCustomLiterals(text: string, rules: ReviewRules, out: TextSpanMatch[]): void {
  for (const rule of rules.customLiterals) {
    // The text is scanned without ANSI codes, so a selection that spans one has to match too.
    const literal = stripAnsiForScan(rule.literal)?.text ?? rule.literal;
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
