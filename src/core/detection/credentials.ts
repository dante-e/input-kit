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
  /\b(?:x-api-key|ocp-apim-subscription-key|x-supabase-auth|x-auth-token|x-csrf-token|x-jfrog-art-api|x-internal-key)[ \t]*:[ \t]*["']?([^\s"',;<>\]})\r\n]+)/gi;
const STRIPE_SIG_HEADER_RE = /\bstripe-signature[ \t]*:[ \t]*([^\r\n"']+)/gi;
const VAULT_UNSEAL_RE = /\b(?:Unseal Key \d+|Recovery Key \d+|Initial Root Token)[ \t]*:[ \t]*([^\s"'`\r\n]{16,256})/gi;
const COOKIE_HEADER_RE =
  /\b(set-cookie|http_cookie|cookie)(?:[ \t]*:[ \t]*([^\r\n]+)|[ \t]*=[ \t]*"([^"\r\n]+)")/gi;
const BEARER_RE = /\bBearer[ \t]+([A-Za-z0-9._~+/=-]{16,2048})/gi;
const URL_SCHEME_RE = /\b([a-zA-Z][a-zA-Z0-9+.-]{1,15}):\/\//g;
const URL_HOST_RE = /[A-Za-z0-9.\-[\]:]+(?=[/?#\s"'<>`,;)\]}\\]|$)/y;
const ORACLE_JDBC_CRED_RE = /\bjdbc:oracle:[a-z]+:([^\s@/]+?\/[^\s@]+)@/gi;
const GO_MYSQL_DSN_RE = /(?<![A-Za-z0-9_.:/-])([A-Za-z0-9._-]+:[^\s"'<>@]+)@(?:tcp|unix|udp)\([^)\r\n]+\)/g;
const SENTRY_DSN_RE = /(?<=https?:\/\/)([0-9a-f]{32})@[A-Za-z0-9.-]*sentry\.io\//gi;
const MAX_URL_CREDENTIAL = 512;

// The key may be quoted, bracketed, URL-bracketed (user%5Bpassword%5D), dotted (spring.datasource.password), JVM `-D...`, LDIF `::`, or underscore-prefixed (_password)
const KV_ASSIGNMENT_RE =
  /(?:(?<=(?:^|\s)-D)|(?<![A-Za-z0-9_.-]))(_?[A-Za-z][A-Za-z0-9_.-]{1,63})(\\*["'`]|\]|%5[Bb][A-Za-z][A-Za-z0-9_.-]{1,40}%5[Dd])?[ \t]*(=>|::|[:=])[ \t]*/g;
const PROSE_PASSWORD_RE =
  /\b(?:(?:my|the|temporary|temp|default|initial|new|old|root|admin|user|db|database)(?:[ \t]+|\+))?password(?:[ \t]+|\+)is(?:[ \t]+|\+)["']?([^\s"'`,;&+]{6,128})["']?/gi;
const YAML_NAME_VALUE_RE =
  /(?:^|\n)[ \t]*-[ \t]*name[ \t]*:[ \t]*["']?([A-Za-z_][A-Za-z0-9_.-]{1,63})["']?[ \t]*\r?\n[ \t]*value[ \t]*:[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`#][^\r\n#]*?))[ \t]*(?:#[^\r\n]*)?(?=\r?\n|$)/g;
const XML_FIELD_RE =
  /<([A-Za-z][\w:.-]{0,63})(?:[ \t][^<>\r\n]{0,200})?>(<!\[CDATA\[[\s\S]{1,4096}?\]\]>|[^<>\r\n]{1,1024})<\/\1>/g;
const XML_SELF_CLOSING_VALUE_RE =
  /<([A-Za-z][\w:.-]{0,63})[ \t]+value=(?:"([^"\r\n]{1,512})"|'([^'\r\n]{1,512})')[ \t]*\/>/g;
const SAML_ATTR_RE =
  /<[\w:.-]*Attribute\b[^<>\r\n]*\bName="([^"\r\n]{1,64})"[^<>\r\n]*>\s*<[\w:.-]*AttributeValue[^<>\r\n]*>([^<>\r\n]{1,512})<\/[\w:.-]*AttributeValue>/gi;
const CLI_FLAG_RE =
  /(?<![\w-])--([a-zA-Z][a-zA-Z0-9-]{1,40})(?:=|[ \t]+)(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`]+))/g;
const DB_CLIENT_PASSWORD_RE =
  /\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\r\n|;]{0,200}?[ \t]-p(?:[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`-][^\s"'`]*))|([^\s"'-][^\s"']*))/g;
const REDIS_CLI_AUTH_RE =
  /\bredis-cli\b[^\r\n|;]{0,200}?[ \t]-a[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`-][^\s"'`]*))/g;
const CONTAINER_LOGIN_PASS_RE =
  /\b(?:docker|podman|nerdctl)\s+login\b[^\r\n|;]{0,200}?[ \t]-p[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`-][^\s"'`]*))/g;
const LDAP_BIND_PASS_RE =
  /\bldap(?:search|modify|add|delete|passwd|whoami)\b[^\r\n|;]{0,300}?[ \t]-w[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`-][^\s"'`]*))/g;
const SSHPASS_RE =
  /\bsshpass\b[^\r\n|;]{0,80}?[ \t]-p[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`-][^\s"'`]*))/g;
const AZ_LOGIN_PASS_RE =
  /\baz\s+login\b[^\r\n|;]{0,300}?[ \t]-p[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`-][^\s"'`]*))/g;
const CURL_USER_RE = /\bcurl\b[^\r\n|;]{0,400}?[ \t](?:-u|--user)[ \t]*["']?([^\s"':]+:[^\s"']+)/g;
const CURL_COOKIE_RE =
  /\bcurl\b[^\r\n|;]{0,400}?[ \t](?:-b|--cookie)[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`]+))/g;
const SIGNED_URL_SIG_RE = /[?&](?:sig|Signature)=([A-Za-z0-9%+/_=-]{20,256})(?=[&\s"'<>#]|$)/g;
const QUERY_AUTH_TOKEN_RE = /[?&]auth=([A-Za-z0-9._~+/-]{20,256})(?=[&\s"'<>#]|$)/gi;
const FIREBASE_AUTH_RE = /firebaseio\.com\/[^\s"'<>]*?[?&]auth=([^\s&"'<>#]{12,256})(?=[&\s"'<>#]|$)/gi;
const OAUTH_CODE_URL_RE = /\/(?:oauth\d*|callback|auth|authorize|token)[^\s"'<>]*?[?&]code=([A-Za-z0-9._~+/-]{12,256})(?=[&\s"'<>#]|$)/gi;
const GHA_ADD_MASK_RE = /^::add-mask::([^\r\n]+)/gm;
const SPACE_CONFIG_TOKEN_RE = /(?:^|\n)[ \t]*(hec_token|api_key|auth_token|access_token)[ \t]+([A-Za-z0-9._~+/=-]{12,256})(?=[ \t]*(?:#[^\r\n]*)?(?:\r?\n|$))/g;
const PYTHON_TUPLE_KV_RE = /\([ \t]*['"]([A-Za-z][A-Za-z0-9_.-]{1,40})['"][ \t]*,[ \t]*['"]([^'"\r\n]{4,256})['"][ \t]*\)/g;
const IMAP_LOGIN_RE = /(?:^|\n)[ \t]*(?!(?:INFO|WARN|ERROR|DEBUG|TRACE|FATAL|LOG)\b)[A-Za-z0-9.]{1,16}[ \t]+LOGIN[ \t]+(?:"[^"\r\n]+"|[^\s"=]+)[ \t]+(?:"([^"\r\n]+)"|([^\s"=]+))/g;
const POP3_PASS_RE = /(?:^|\n)[ \t]*(?:C:[ \t]*)?PASS[ \t]+([^\r\n]{4,256})/g;
const SASL_AUTH_RE = /\bAUTH(?:ENTICATE)?[ \t]+(?:PLAIN|XOAUTH2|OAUTHBEARER)[ \t]+([A-Za-z0-9+/=._-]{12,512})/gi;
const SMTP_AUTH_LOGIN_PASS_RE = /334[ \t]+UGFzc3dvcmQ6[ \t]*\r?\n(?:C:[ \t]*)?([A-Za-z0-9+/=]{6,256})/g;
const NETRC_PASSWORD_RE = /(?:^|\s)password[ \t]+([^\s"'`]{4,256})/gi;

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
    re: /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}(?![A-Za-z0-9])/g,
    labelPrefix: 'API_KEY',
    reason: 'AWS access key ID format detected',
  },
  {
    marker: 'FwoGZXIv',
    re: /(?<![A-Za-z0-9+/=_-])FwoGZXIv[A-Za-z0-9+/=_-]{80,}(?![A-Za-z0-9+/=_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'AWS session token detected',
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
    marker: 'xapp-',
    re: /(?<![A-Za-z0-9_-])xapp-\d-[A-Z0-9]+-\d+-[A-Za-z0-9]{16,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Slack app-level token detected',
  },
  {
    marker: 'AIza',
    re: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Google API key format detected',
  },
  {
    marker: 'ya29.',
    re: /(?<![A-Za-z0-9_-])ya29\.[A-Za-z0-9._-]{30,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Google OAuth access token detected',
  },
  {
    marker: '1//0',
    re: /(?<![A-Za-z0-9_-])1\/\/0[A-Za-z0-9_-]{30,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Google OAuth refresh token detected',
  },
  {
    marker: 'gl',
    re: /(?<![A-Za-z0-9_-])gl(?:pat|oas|rt|dt|soat|ft|cbt)-[A-Za-z0-9._-]{20,255}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'GitLab access token detected',
  },
  {
    marker: '_',
    re: /(?<![A-Za-z0-9_-])(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,255}(?![A-Za-z0-9_-])/g,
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
    re: /(?<![A-Za-z0-9_-])whsec_[A-Za-z0-9+/=_-]{24,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'SECRET',
    reason: 'Webhook signing secret detected',
  },
  {
    marker: 'sb',
    re: /(?<![A-Za-z0-9_-])(?:sbp_[a-f0-9]{40}|sb_secret_[A-Za-z0-9_-]{20,128})(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Supabase secret token detected',
  },
  {
    marker: 'lin_api_',
    re: /(?<![A-Za-z0-9_-])lin_api_[A-Za-z0-9]{32,64}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Linear API key detected',
  },
  {
    marker: 'pypi-',
    re: /(?<![A-Za-z0-9_-])pypi-AgEI[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'PyPI API token detected',
  },
  {
    marker: 'key-',
    re: /(?<![A-Za-z0-9_-])key-[0-9a-f]{32}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Mailgun API key detected',
  },
  {
    marker: 'hv',
    re: /(?<![A-Za-z0-9_-])hv[sbr]\.[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'HashiCorp Vault token detected',
  },
  {
    marker: 'shp',
    re: /(?<![A-Za-z0-9_-])shp(?:at|ss|ca|pa)_[0-9a-fA-F]{32}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Shopify access token detected',
  },
  {
    marker: 'sq0',
    re: /(?<![A-Za-z0-9_-])sq0(?:atp|csp)-[A-Za-z0-9_-]{22,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Square access token detected',
  },
  {
    marker: '_v1_',
    re: /(?<![A-Za-z0-9_-])do[por]_v1_[0-9a-f]{64}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'DigitalOcean token detected',
  },
  {
    marker: 'dckr_',
    re: /(?<![A-Za-z0-9_-])dckr_(?:pat|oat)_[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Docker Hub token detected',
  },
  {
    marker: 'gl',
    re: /(?<![A-Za-z0-9_-])gl(?:sa|c)_[A-Za-z0-9_=-]{24,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Grafana token detected',
  },
  {
    marker: 'pplx-',
    re: /(?<![A-Za-z0-9_-])pplx-[A-Za-z0-9]{32,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Perplexity API key detected',
  },
  {
    marker: 'xai-',
    re: /(?<![A-Za-z0-9_-])xai-[A-Za-z0-9_-]{32,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'xAI API key detected',
  },
  {
    marker: 'gsk_',
    re: /(?<![A-Za-z0-9_-])gsk_[A-Za-z0-9]{32,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Groq API key detected',
  },
  {
    marker: 'r8_',
    re: /(?<![A-Za-z0-9_-])r8_[A-Za-z0-9]{32,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Replicate API token detected',
  },
  {
    marker: 're_',
    re: /(?<![A-Za-z0-9_-])re_[A-Za-z0-9_]{24,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Resend API key detected',
  },
  {
    marker: 'NRAK-',
    re: /(?<![A-Za-z0-9_-])NRAK-[A-Z0-9]{27}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'New Relic API key detected',
  },
  {
    marker: 'vc',
    re: /(?<![A-Za-z0-9_-])vc[ap]_[A-Za-z0-9]{24,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Vercel token detected',
  },
  {
    marker: 'ntn_',
    re: /(?<![A-Za-z0-9_-])ntn_[A-Za-z0-9]{32,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Notion integration token detected',
  },
  {
    marker: 'figd_',
    re: /(?<![A-Za-z0-9_-])figd_[A-Za-z0-9_-]{24,128}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Figma access token detected',
  },
  {
    marker: 'AGE-SECRET-KEY-',
    re: /(?<![A-Za-z0-9_-])AGE-SECRET-KEY-1[A-Z0-9]{58}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'PRIVATE_KEY',
    reason: 'Age secret key detected',
  },
  {
    marker: 'ATATT3x',
    re: /(?<![A-Za-z0-9_-])ATATT3x[A-Za-z0-9_-]{32,255}(?:=[A-Za-z0-9]{6,16})?(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Atlassian API token detected',
  },
  {
    marker: ':AA',
    re: /(?<![A-Za-z0-9])\d{8,12}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'Telegram bot token detected',
  },
  {
    marker: 'sk_',
    re: /(?<![A-Za-z0-9_-])sk_[0-9a-f]{48}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'Provider secret key (sk_<hex>) detected',
  },
  {
    marker: 'AC',
    re: /(?<![A-Za-z0-9])AC[0-9a-f]{32}(?![A-Za-z0-9])/g,
    labelPrefix: 'API_KEY',
    reason: 'Twilio account SID detected',
  },
  {
    marker: 'SK',
    re: /(?<![A-Za-z0-9])SK[0-9a-f]{32}(?![A-Za-z0-9])/g,
    labelPrefix: 'API_KEY',
    reason: 'Twilio API key SID detected',
  },
  {
    marker: '$2',
    re: /(?<![A-Za-z0-9$])\$2[abxy]\$\d{2}\$[./A-Za-z0-9]{53}(?![./A-Za-z0-9])/g,
    labelPrefix: 'PASSWORD',
    reason: 'bcrypt password hash detected',
  },
  {
    marker: '$argon2',
    re: /(?<![A-Za-z0-9$])\$argon2(?:id|i|d)\$v=\d+\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/=_-]+\$[A-Za-z0-9+/=_-]+/g,
    labelPrefix: 'PASSWORD',
    reason: 'Argon2 password hash detected',
  },
  {
    marker: 'sq',
    re: /(?<![A-Za-z0-9_-])sq[pua]_[0-9a-f]{40}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'TOKEN',
    reason: 'SonarQube token detected',
  },
  {
    marker: 'AKCp',
    re: /(?<![A-Za-z0-9_-])AKCp[A-Za-z0-9]{40,}(?![A-Za-z0-9_-])/g,
    labelPrefix: 'API_KEY',
    reason: 'JFrog Artifactory API key detected',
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
  {
    marker: 'webhook.office.com/webhookb2/',
    re: /(?<=webhook\.office\.com\/webhookb2\/)[0-9a-fA-F-]+@[0-9a-fA-F-]+\/IncomingWebhook\/[A-Za-z0-9_-]{16,}\/[0-9a-fA-F-]+/g,
    labelPrefix: 'SECRET',
    reason: 'Microsoft Teams webhook path detected',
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

const COOKIE_SENSITIVE_WORD_RE =
  /^(?:sess(?:ion)?|sid|auth|tok(?:en)?|csrf|xsrf|jwt|key|secret|pass(?:word)?|cred(?:ential)?|user|uid|login|oauth|refresh|remember)$/i;

/** True when a Cookie: pair is a harmless UI/locale preference (`theme=dark`, `lang=en-US`, `sidebar=collapsed`, `pref=compact`). */
function isBenignCookiePair(name: string, value: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.some((w) => COOKIE_SENSITIVE_WORD_RE.test(w))) return false;
  return /^(?:[A-Za-z]{2}(?:[_-][A-Za-z]{2})?|[A-Z]{2,5}|[a-z_-]{1,12}|[a-z]+(?:-[a-z0-9]{1,6}){1,2}|\d{1,3})$/.test(
    value,
  );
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
    (text.includes(':') || text.includes('=')) &&
    (text.includes('uthorization') ||
      text.includes('UTHORIZATION') ||
      text.includes('api-key') ||
      text.includes('API-Key') ||
      text.includes('API-KEY') ||
      text.includes('ubscription-Key') ||
      text.includes('ubscription-key') ||
      text.includes('supabase-auth') ||
      text.includes('Supabase-Auth') ||
      text.includes('auth-token') ||
      text.includes('Auth-Token') ||
      text.includes('csrf-token') ||
      text.includes('Csrf-Token') ||
      text.includes('CSRF-Token') ||
      text.includes('jfrog-art-api') ||
      text.includes('JFrog-Art-Api') ||
      text.includes('internal-key') ||
      text.includes('Internal-Key') ||
      text.includes('ripe-Signature') ||
      text.includes('ripe-signature') ||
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
      // Skip JS template strings (`Bearer ${tok}`) and TS/code type annotations (`authorization: string = ...`)
      if (trimmedRight.startsWith('`') && trimmedRight.includes('${')) continue;
      if (/^(?:string|number|boolean|unknown|any|object|null|undefined)(?:[\s|=;?,)&]|$)/i.test(trimmedRight)) {
        continue;
      }

      const valOffsetInFull = full.lastIndexOf(rawVal);
      if (valOffsetInFull < 0) continue;
      const valStart = m.index + valOffsetInFull;

      // Key-value auth schemes: Digest, OAuth, MAC, HOBA -> mask only sensitive param values on the line.
      if (/^(?:digest|oauth|mac|hoba)[ \t]+/i.test(trimmedRight)) {
        const lineEnd = text.indexOf('\n', valStart);
        const schemeLine = text.slice(valStart, lineEnd === -1 ? text.length : lineEnd);
        const paramRe =
          /\b(response|nonce|cnonce|opaque|oauth_consumer_key|oauth_token|oauth_nonce|oauth_signature|mac|id|result)[ \t]*=[ \t]*(?:"([^"\r\n]+)"|([^\s"',;)]+))/gi;
        let pm: RegExpExecArray | null;
        let matchedParam = false;
        while ((pm = paramRe.exec(schemeLine)) !== null) {
          matchedParam = true;
          const val = pm[2] ?? pm[3];
          if (!val || PLACEHOLDER_TOKEN_RE.test(val) || isPlaceholderValue(val)) continue;
          const vStart = valStart + pm.index + pm[0].length - val.length - (pm[2] !== undefined ? 1 : 0);
          out.push({
            start: vStart,
            end: vStart + val.length,
            category: 'credential',
            severity: 'mask',
            reason: `Authorization ${pm[1]!.toLowerCase()} detected`,
            matchValue: val,
            lookupKey: normalizeLookupKey('credential', val),
            labelPrefix: 'CREDENTIAL',
            userDefined: false,
          });
        }
        if (matchedParam) continue;
      }

      const schemeMatch = /^(bearer|basic|token|apikey|dpop|ntlm|negotiate|splunk|hoba)[ \t]+([^\s"',;<>\]})]+)/i.exec(
        trimmedRight,
      );
      if (schemeMatch && schemeMatch[2]) {
        let token = schemeMatch[2];
        // Trim trailing sentence period if followed by whitespace or end-of-line
        if (token.endsWith('.')) {
          const afterTok = valStart + schemeMatch[0].length;
          if (afterTok >= text.length || /[\s,;)\\]/.test(text[afterTok]!)) {
            token = token.slice(0, -1);
          }
        }
        // Skip already-masked tokens and env/variable placeholders like `$API_TOKEN`, `${TOKEN}`, `` `Bearer ${x}` ``.
        if (
          token.length === 0 ||
          PLACEHOLDER_TOKEN_RE.test(token) ||
          isPlaceholderValue(token) ||
          /^\$[A-Za-z_{]/.test(token)
        ) {
          continue;
        }
        const tokenStart = valStart + schemeMatch[0].length - schemeMatch[2].length;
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

      if (
        !PLACEHOLDER_TOKEN_RE.test(trimmedRight) &&
        !isPlaceholderValue(trimmedRight) &&
        !/^\$[A-Za-z_{]/.test(trimmedRight) &&
        !trimmedRight.includes('${') &&
        !NON_SECRET_KV_LITERALS.has(trimmedRight.toLowerCase())
      ) {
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
      let val = m[1];
      if (!val) continue;
      if (val.endsWith('.') && (m.index + m[0].length >= text.length || /[\s,;)]/.test(text[m.index + m[0].length]!))) {
        val = val.slice(0, -1);
      }
      if (!val || PLACEHOLDER_TOKEN_RE.test(val) || isPlaceholderValue(val) || NON_SECRET_KV_LITERALS.has(val.toLowerCase())) continue;
      const valStart = m.index + m[0].length - m[1]!.length;
      out.push({
        start: valStart,
        end: valStart + val.length,
        category: 'credential',
        severity: 'mask',
        reason: 'API key header value detected',
        matchValue: val,
        lookupKey: normalizeLookupKey('credential', val),
        labelPrefix: 'API_KEY',
        userDefined: false,
      });
    }

    // Stripe-Signature: t=1766692000,v1=<hex>,v0=<hex> -> preserve public timestamp `t=`, mask each `v\d=` HMAC.
    if (text.includes('ripe-Signature') || text.includes('ripe-signature')) {
      STRIPE_SIG_HEADER_RE.lastIndex = 0;
      while ((m = STRIPE_SIG_HEADER_RE.exec(text)) !== null) {
        const body = m[1]!;
        const bodyStart = m.index + m[0].length - body.length;
        const sigRe = /\bv\d+=([0-9a-fA-F]{24,128})\b/g;
        let sm: RegExpExecArray | null;
        while ((sm = sigRe.exec(body)) !== null) {
          const hex = sm[1]!;
          const start = bodyStart + sm.index + sm[0].length - hex.length;
          pushCredential(out, start, hex, 'SIGNATURE', 'Stripe webhook signature detected');
        }
      }
    }

    const pushCookiePair = (
      headerName: string,
      pairText: string,
      pairBaseOffset: number,
    ): void => {
      const eqIdx = pairText.indexOf('=');
      if (eqIdx === -1) return;
      const name = pairText.slice(0, eqIdx).trim().toLowerCase();
      if (name.length === 0 || COOKIE_ATTR_NAMES.has(name)) return;
      const rawValue = pairText.slice(eqIdx + 1);
      const leadingWs = rawValue.length - rawValue.trimStart().length;
      let trimmedValue = rawValue.trim();
      let vStart = pairBaseOffset + eqIdx + 1 + leadingWs;
      // Preserve surrounding matching quotes on Set-Cookie / Cookie values
      if (
        trimmedValue.length >= 2 &&
        ((trimmedValue[0] === '"' && trimmedValue[trimmedValue.length - 1] === '"') ||
          (trimmedValue[0] === "'" && trimmedValue[trimmedValue.length - 1] === "'"))
      ) {
        trimmedValue = trimmedValue.slice(1, -1);
        vStart += 1;
      }
      if (
        trimmedValue.length === 0 ||
        PLACEHOLDER_TOKEN_RE.test(trimmedValue) ||
        isPlaceholderValue(trimmedValue)
      ) {
        return;
      }
      // In Cookie headers, skip harmless preference values (`theme=dark`, `lang=en-US`, `locale=fr_FR`, `tz=UTC`, `currency=USD`, `region=us-east-1`, `sidebar=collapsed`).
      if (headerName !== 'set-cookie' && isBenignCookiePair(name, trimmedValue)) {
        return;
      }
      out.push({
        start: vStart,
        end: vStart + trimmedValue.length,
        category: 'credential',
        severity: 'mask',
        reason: `${headerName === 'set-cookie' ? 'Set-Cookie' : 'Cookie'} value detected`,
        matchValue: trimmedValue,
        lookupKey: normalizeLookupKey('credential', trimmedValue),
        labelPrefix: 'COOKIE',
        userDefined: false,
      });
    };

    const splitQuotedSemicolons = (s: string): Array<{ text: string; offset: number }> => {
      const parts: Array<{ text: string; offset: number }> = [];
      let start = 0;
      let inQuote = '';
      for (let i = 0; i < s.length; i++) {
        const ch = s[i]!;
        if (inQuote) {
          if (ch === '\\' && i + 1 < s.length) {
            i++;
            continue;
          }
          if (ch === inQuote) inQuote = '';
        } else if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === ';') {
          parts.push({ text: s.slice(start, i), offset: start });
          start = i + 1;
        }
      }
      parts.push({ text: s.slice(start), offset: start });
      return parts;
    };

    COOKIE_HEADER_RE.lastIndex = 0;
    while ((m = COOKIE_HEADER_RE.exec(text)) !== null) {
      const headerName = (m[1] ?? '').toLowerCase();
      let rawCookies = m[2] ?? m[3];
      if (!rawCookies) continue;
      const isQuotedLogfmt = m[3] !== undefined;
      const baseOffset = m.index + m[0].length - rawCookies.length - (isQuotedLogfmt ? 1 : 0);
      // Stop at literal `\r\n` / `\n` inside Python `b'Cookie: ...\r\n...'` dumps
      const escNl = rawCookies.search(/\\r\\n|\\n/);
      if (escNl !== -1) rawCookies = rawCookies.slice(0, escNl);
      // In `curl -H "Cookie: sid=abc" https://...`, stop at the closing header quote.
      const beforeQuote = m.index > 0 ? text[m.index - 1] : '';
      if (!isQuotedLogfmt && (beforeQuote === '"' || beforeQuote === "'")) {
        const closeIdx = rawCookies.indexOf(beforeQuote);
        if (closeIdx !== -1) rawCookies = rawCookies.slice(0, closeIdx);
      }

      if (headerName === 'set-cookie') {
        // Handle folded comma-separated Set-Cookie headers while ignoring commas inside `Expires=Wed, 21 Oct...`.
        const segments: Array<{ text: string; offset: number }> = [];
        let segStart = 0;
        const commaRe = /,[ \t]+(?=[A-Za-z_][A-Za-z0-9_.-]*=)/g;
        let cm: RegExpExecArray | null;
        while ((cm = commaRe.exec(rawCookies)) !== null) {
          const prevChunk = rawCookies.slice(Math.max(segStart, cm.index - 16), cm.index);
          if (/expires=[a-z]{3}$/i.test(prevChunk.trim())) continue;
          segments.push({ text: rawCookies.slice(segStart, cm.index), offset: baseOffset + segStart });
          segStart = cm.index + cm[0].length;
        }
        segments.push({ text: rawCookies.slice(segStart), offset: baseOffset + segStart });
        for (const seg of segments) {
          const firstPair = splitQuotedSemicolons(seg.text)[0]!;
          pushCookiePair(headerName, firstPair.text, seg.offset);
        }
      } else {
        // Handle outer quoted cookie header (`HTTP_COOKIE: "a=1; b=2"`)
        let inner = rawCookies;
        let innerOff = baseOffset;
        const trimmed = inner.trim();
        if (
          !isQuotedLogfmt &&
          trimmed.length >= 2 &&
          trimmed[0] === '"' &&
          trimmed[trimmed.length - 1] === '"' &&
          !trimmed.slice(1, -1).includes('"')
        ) {
          const lead = inner.length - inner.trimStart().length;
          inner = trimmed.slice(1, -1);
          innerOff += lead + 1;
        }
        for (const part of splitQuotedSemicolons(inner)) {
          pushCookiePair(headerName, part.text, innerOff + part.offset);
        }
      }
    }
  }
}

/**
 * Finds `user:password@` in a URL, Oracle thin JDBC `user/pass@`, Go MySQL DSN `user:pass@tcp(...)`,
 * and Sentry DSN keys.
 */
export function scanUrlCredentials(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('@')) return;
  if (text.includes('://')) {
    URL_SCHEME_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = URL_SCHEME_RE.exec(text)) !== null) {
      const start = m.index + m[0].length;
      const tail = text.slice(start, start + MAX_URL_CREDENTIAL);
      const token = /^[^\s"'<>`]*/.exec(tail)![0];
      const authority = /^[^/?#]*/.exec(token)![0];
      let at = lastAtBeforeHost(authority, token);
      if (at === -1 && !authority.includes('@')) {
        const isHttp = /^https?$/i.test(m[1]!);
        if (!isHttp) {
          // host:5432/db?owner=a@b.com has a port, not a password
          if (!/^[^:]*:\d+$/.test(authority)) at = lastAtBeforeHost(token, token);
        } else if (/^[^/:@#?]+:[^/@]+$/.test(authority)) {
          // HTTP(S) URL with literal `#` or `?` inside password before the first `/` (e.g. `.git-credentials`)
          const beforeSlash = /^[^/]*/.exec(token)![0];
          at = lastAtBeforeHost(beforeSlash, token);
        }
      }
      if (at === -1) continue;
      const creds = token.slice(0, at);
      const colon = creds.indexOf(':');
      if (colon === -1 || colon === creds.length - 1) continue;
      pushCredential(out, start, creds, 'CREDENTIAL', 'Embedded credentials in URL detected');
    }
    if (text.includes('sentry.io')) {
      SENTRY_DSN_RE.lastIndex = 0;
      let sm: RegExpExecArray | null;
      while ((sm = SENTRY_DSN_RE.exec(text)) !== null) {
        pushCredential(out, sm.index, sm[1]!, 'CREDENTIAL', 'Sentry DSN key detected');
      }
    }
  }
  if (text.includes('jdbc:oracle:')) {
    ORACLE_JDBC_CRED_RE.lastIndex = 0;
    let om: RegExpExecArray | null;
    while ((om = ORACLE_JDBC_CRED_RE.exec(text)) !== null) {
      const creds = om[1]!;
      const start = om.index + om[0].length - creds.length - 1;
      pushCredential(out, start, creds, 'CREDENTIAL', 'Oracle JDBC credentials detected');
    }
  }
  if (text.includes('@tcp(') || text.includes('@unix(') || text.includes('@udp(')) {
    GO_MYSQL_DSN_RE.lastIndex = 0;
    let gm: RegExpExecArray | null;
    while ((gm = GO_MYSQL_DSN_RE.exec(text)) !== null) {
      const creds = gm[1]!;
      pushCredential(out, gm.index, creds, 'CREDENTIAL', 'Go DSN credentials detected');
    }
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
  allowMultiline = false,
): {
  valStart: number;
  valEnd: number;
  value: string;
} | null {
  if (start >= text.length) return null;
  // Skip YAML anchor prefix before scalar value: `password: &dbpw YamlAnchor!99`
  if (separator === ':' && text[start] === '&') {
    const anchor = /^&[A-Za-z0-9_-]+[ \t]+/.exec(text.slice(start, start + 64));
    if (anchor) {
      start += anchor[0].length;
      if (start >= text.length) return null;
    }
  }
  const first = text[start];
  // Skip template placeholders (${{...}}, ${VAR}, {{...}}), SQL/GraphQL bind variables ($1, $password, ?),
  // Terraform markers `(sensitive value)` / `(known after apply)`, Rust ref types (&str), and redaction markers.
  if (!isCustomField && (first === '$' || first === '?' || first === '{' || first === '[' || first === '(' || first === '&')) {
    const slice = text.slice(start, start + 140);
    const ph =
      /^(?:\$\{\{[^{}\r\n]{1,128}\}\}|\$\{[A-Za-z_][\w.-]*\}|\$(?:\d+|[A-Za-z_]\w*)(?=[\s,;)&\]}'"]|$)|\?(?=[\s,;)&\]}'"]|$)|\{\{[^{}\r\n]{1,64}\}\}|\[(?:REDACTED|FILTERED|MASKED|HIDDEN|SECRET|OMITTED)\]|\((?:sensitive(?: value)?|known after apply)\)|&(?:'[a-z_]+[ \t]+)?(?:mut[ \t]+)?(?:str|\[u8\]|String)\b)/i.exec(
        slice,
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
  // TOML / Python triple-quoted multiline string: """...""" or '''...'''
  if ((first === '"' || first === "'") && text[start + 1] === first && text[start + 2] === first) {
    const delim = first.repeat(3);
    const close = text.indexOf(delim, start + 3);
    if (close !== -1 && close - (start + 3) <= 8192) {
      let valStart = start + 3;
      let valEnd = close;
      if (text[valStart] === '\r') valStart++;
      if (text[valStart] === '\n') valStart++;
      if (valEnd > valStart && text[valEnd - 1] === '\n') valEnd--;
      if (valEnd > valStart && text[valEnd - 1] === '\r') valEnd--;
      const inner = text.slice(valStart, valEnd);
      if (inner.trim().length > 0) return { valStart, valEnd, value: inner };
    }
    return null;
  }
  if (first === '"' || first === "'") {
    const quote = first;
    let i = start + 1;
    const maxEnd = Math.min(text.length, start + (allowMultiline ? 4096 : 1024));
    while (i < maxEnd) {
      const ch = text[i];
      if (ch === '\\' && i + 1 < maxEnd) {
        i += 2;
        continue;
      }
      // YAML / SQL doubled single-quote escape: 'O''ConnorSecret99'
      if (quote === "'" && ch === "'" && text[i + 1] === "'") {
        i += 2;
        continue;
      }
      if (ch === quote) break;
      if ((ch === '\n' || ch === '\r') && !allowMultiline) return null;
      i += 1;
    }
    if (i >= text.length || text[i] !== quote) return null;
    const inner = text.slice(start + 1, i);
    if (inner.length === 0) return null;
    return { valStart: start + 1, valEnd: i, value: inner };
  }

  let end = start;
  const unquotedCap = start + MAX_TYPED_VALUE;
  while (end < text.length && end < unquotedCap) {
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
  // Avoid matching code annotations (including GraphQL non-null types like `String!`), function calls (`os.Getenv(`),
  // HCL/IaC references (`random_password.db.result`, `var.db_pass`), or obvious non-secret literals.
  const lower = value.toLowerCase();
  if (!isCustomField) {
    const word = lower.replace(/[)\]}>;,&:!?]+$/, '');
    if (NON_SECRET_KV_LITERALS.has(word) || CODE_WORDS.has(word)) return null;
    if (/^[A-Za-z_][\w.]*\(/.test(value)) return null;
    if (
      /^(?:var|local|data|module|random_password|aws_secretsmanager_secret_version|azurerm_key_vault_secret|google_secret_manager_secret_version)\.[A-Za-z0-9_.\[\]]+$/.test(
        value,
      )
    ) {
      return null;
    }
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
    let rawKey = m[1];
    const keyClose = m[2];
    const separator = m[3];
    if (!rawKey || !separator) continue;
    // Support URL-encoded bracketed form keys: `user%5Bpassword%5D=Hunter2%219`
    if (keyClose && /^%5[Bb]/.test(keyClose)) {
      rawKey = keyClose.slice(3, -3);
    }
    // `token => fetch(token)` is a function. A quoted key or a :symbol is a field.
    if (separator === '=>' && !keyClose && text[m.index - 1] !== ':') continue;
    // "key": value is JSON, which has its own scanner. arr[key] = value is code.
    if (separator === ':' && (keyClose === '"' || keyClose === ']')) continue;
    if (separator === '=' && keyClose === ']') continue;
    // Skip `:secret:prod/db` inside an AWS ARN (`arn:aws:secretsmanager:...:123456789012:secret:...`)
    if (
      separator === ':' &&
      m.index > 0 &&
      text[m.index - 1] === ':' &&
      /arn:aws(?:-[a-z]+)?:[a-z0-9-]+:[^:\s]*:\d{12}:$/i.test(text.slice(Math.max(0, m.index - 64), m.index))
    ) {
      continue;
    }

    const normKey = normalizeFieldKey(rawKey);
    const customRule = customFieldMap.get(normKey);
    const sensitiveKey = sensitiveAssignmentKey(rawKey, normKey);
    if (!customRule && !sensitiveKey) continue;

    const valuePos = m.index + m[0].length;
    // Let dedicated multi-word identifier scanners handle space-separated SSN/NINO/card values cleanly.
    if (!customRule) {
      const look = text.slice(valuePos, valuePos + 24);
      if (
        (normKey.includes('ssn') && /^\d{3} \d{2} \d{4}(?![A-Za-z0-9_-])/.test(look)) ||
        ((normKey === 'nino' || normKey === 'ninumber' || normKey.includes('nationalinsurance')) &&
          /^[A-Za-z]{2} \d{2} \d{2} \d{2} [A-Da-d](?![A-Za-z0-9])/.test(look)) ||
        ((normKey.includes('card') || normKey === 'ccnumber') && /^\d{4} \d{4} \d{4} \d{1,4}/.test(look))
      ) {
        continue;
      }
    }
    const emitKv = (vStart: number, vEnd: number, val: string): void => {
      if (isPlaceholderValue(val)) return;
      if (customRule) {
        const labelPrefix = sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD');
        out.push({
          start: vStart,
          end: vEnd,
          category: 'custom_field',
          severity: 'mask',
          reason: `Custom field "${customRule.fieldName}" matched`,
          matchValue: val,
          lookupKey: normalizeLookupKey('custom_field', val),
          labelPrefix,
          userDefined: true,
        });
      } else if (sensitiveKey) {
        const labelPrefix = getSensitiveKeyPrefix(sensitiveKey);
        out.push({
          start: vStart,
          end: vEnd,
          category: 'credential',
          severity: 'mask',
          reason: `Credential assignment "${rawKey}" detected`,
          matchValue: val,
          lookupKey: normalizeLookupKey('credential', val),
          labelPrefix,
          userDefined: false,
        });
      }
    };

    const isTyped = !customRule && isTypedSecretKey(sensitiveKey!);
    const allowMultiline = Boolean(customRule || sensitiveKey);
    const extracted = extractAssignedValue(text, valuePos, separator, customRule !== undefined, isTyped, allowMultiline);
    if (!extracted) {
      // Terraform plan diff with placeholder/null LHS: `~ api_key = (sensitive value) -> "NewKey"` or `null -> "NewKey"`
      const skipLhs = /^(?:\((?:sensitive(?: value)?|known after apply)\)|null|undefined|""|''|\[(?:REDACTED|FILTERED)\])[ \t]*->[ \t]*/i.exec(
        text.slice(valuePos, valuePos + 64),
      );
      if (skipLhs) {
        const rhs = extractAssignedValue(
          text,
          valuePos + skipLhs[0].length,
          separator,
          customRule !== undefined,
          isTyped,
          false,
        );
        if (rhs) {
          emitKv(rhs.valStart, rhs.valEnd, rhs.value);
          if (rhs.valEnd > KV_ASSIGNMENT_RE.lastIndex) KV_ASSIGNMENT_RE.lastIndex = rhs.valEnd;
        }
      }
      continue;
    }

    let { valStart, valEnd, value } = extracted;
    // LDIF `::` RFC 2849 continuation lines (indented by a single leading space)
    if (separator === '::') {
      const contRe = /(?:\r?\n [A-Za-z0-9+/=]{1,200})+/y;
      contRe.lastIndex = valEnd;
      const cont = contRe.exec(text);
      if (cont) {
        valEnd += cont[0].length;
        value = text.slice(valStart, valEnd);
      }
    }
    if (isPlaceholderValue(value)) {
      const afterPh = text[valEnd] === '"' || text[valEnd] === "'" ? valEnd + 1 : valEnd;
      const arrow = /^[ \t]*->[ \t]*/.exec(text.slice(afterPh, afterPh + 16));
      if (arrow) {
        const rhs = extractAssignedValue(text, afterPh + arrow[0].length, separator, customRule !== undefined, isTyped, false);
        if (rhs) {
          emitKv(rhs.valStart, rhs.valEnd, rhs.value);
          if (rhs.valEnd > KV_ASSIGNMENT_RE.lastIndex) KV_ASSIGNMENT_RE.lastIndex = rhs.valEnd;
        }
      }
      continue;
    }
    // Guard short/numeric `sid=1` noise: require >= 6 chars for bare `sid`
    if (!customRule && normKey === 'sid' && value.length < 6) continue;
    // Skip `kubectl describe secret` byte counts: `password: 32 bytes`, `tls.key: 1679 bytes`
    if (
      !customRule &&
      /^\d+$/.test(value) &&
      /^[ \t]+(?:bytes?|bits?|KB|kB|MB|GB|chars?|ms|s|seconds?)\b/i.test(text.slice(valEnd, valEnd + 16))
    ) {
      continue;
    }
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

    emitKv(valStart, valEnd, value);
    // Advance past the matched value so pathological repeats (`password:password:password:...`) stay O(n).
    let nextPos = valEnd;
    if (text[nextPos] === '"' || text[nextPos] === "'") nextPos++;
    // Terraform plan diff arrow: `~ api_key = "old_key" -> "new_key"`
    const arrowMatch = /^[ \t]*->[ \t]*/.exec(text.slice(nextPos, nextPos + 16));
    if (arrowMatch) {
      const rhs = extractAssignedValue(text, nextPos + arrowMatch[0].length, separator, customRule !== undefined, isTyped, false);
      if (rhs) {
        emitKv(rhs.valStart, rhs.valEnd, rhs.value);
        nextPos = rhs.valEnd;
      }
    }
    if (nextPos > KV_ASSIGNMENT_RE.lastIndex) KV_ASSIGNMENT_RE.lastIndex = nextPos;
  }
  }

  // Signed URL query parameters: Azure SAS / Logic Apps / SAML `?sig=...` / `?Signature=...`, Firebase RTDB `?auth=...`, OAuth callback `?code=...`
  if (text.includes('sig=') || text.includes('Signature=')) {
    SIGNED_URL_SIG_RE.lastIndex = 0;
    while ((m = SIGNED_URL_SIG_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      pushCredential(out, start, value, 'SIGNATURE', 'Signed URL signature parameter detected');
    }
  }
  if (text.includes('auth=')) {
    if (text.includes('firebaseio.com')) {
      FIREBASE_AUTH_RE.lastIndex = 0;
      while ((m = FIREBASE_AUTH_RE.exec(text)) !== null) {
        const value = m[1]!;
        const start = m.index + m[0].length - value.length;
        pushCredential(out, start, value, 'TOKEN', 'Firebase RTDB auth query token detected');
      }
    }
    QUERY_AUTH_TOKEN_RE.lastIndex = 0;
    while ((m = QUERY_AUTH_TOKEN_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      pushCredential(out, start, value, 'TOKEN', 'URL auth query token detected');
    }
  }
  if (text.includes('Unseal Key') || text.includes('Recovery Key') || text.includes('Initial Root Token')) {
    VAULT_UNSEAL_RE.lastIndex = 0;
    while ((m = VAULT_UNSEAL_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      pushCredential(out, start, value, 'SECRET', 'Vault unseal/root credential detected');
    }
  }
  if (text.includes('code=') && /\/(?:oauth|callback|auth|token)/i.test(text)) {
    OAUTH_CODE_URL_RE.lastIndex = 0;
    while ((m = OAUTH_CODE_URL_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      pushCredential(out, start, value, 'TOKEN', 'OAuth authorization code parameter detected');
    }
  }

  // GitHub Actions `::add-mask::<secret>` workflow command
  if (text.includes('::add-mask::')) {
    GHA_ADD_MASK_RE.lastIndex = 0;
    while ((m = GHA_ADD_MASK_RE.exec(text)) !== null) {
      const value = m[1]!.trim();
      if (!value) continue;
      const start = m.index + 12;
      pushCredential(out, start, value, 'SECRET', 'GitHub Actions add-mask secret detected');
    }
  }

  // Space-separated config directives (`hec_token <uuid>`, `api_key <token>`)
  if (/(?:hec_token|api_key|auth_token|access_token)[ \t]+/.test(text)) {
    SPACE_CONFIG_TOKEN_RE.lastIndex = 0;
    while ((m = SPACE_CONFIG_TOKEN_RE.exec(text)) !== null) {
      const value = m[2]!;
      if (NON_SECRET_KV_LITERALS.has(value.toLowerCase())) continue;
      const start = m.index + m[0].length - value.length;
      pushCredential(out, start, value, getSensitiveKeyPrefix(m[1]!), `Space-separated "${m[1]}" credential detected`);
    }
  }

  // Python / gRPC header tuples: `[('x-api-key', 'pk_grpc_...'), ('authorization', 'Basic ...')]`
  if (text.includes('(') && text.includes(',')) {
    PYTHON_TUPLE_KV_RE.lastIndex = 0;
    while ((m = PYTHON_TUPLE_KV_RE.exec(text)) !== null) {
      const key = m[1]!;
      const value = m[2]!;
      const norm = normalizeFieldKey(key);
      const customRule = customFieldMap.get(norm);
      const sensitive = isSensitiveJsonKey(key) ? key : sensitiveAssignmentKey(key, norm);
      if (!customRule && !sensitive) continue;
      const valStart = m.index + m[0].lastIndexOf(value);
      const labelPrefix = customRule
        ? sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD')
        : getSensitiveKeyPrefix(sensitive!);
      pushCredential(out, valStart, value, labelPrefix, `Tuple credential "${key}" detected`);
    }
  }

  // IMAP LOGIN, POP3 PASS, SMTP/IMAP AUTH PLAIN/XOAUTH2/LOGIN
  if (/\b(?:LOGIN|PASS|AUTH(?:ENTICATE)?)\b/i.test(text)) {
    IMAP_LOGIN_RE.lastIndex = 0;
    while ((m = IMAP_LOGIN_RE.exec(text)) !== null) {
      const quoted = m[1];
      const value = quoted ?? m[2];
      if (!value || value.length < 3) continue;
      // IMAP literal password syntax: `a001 LOGIN alice {12}\nImapLitPass!`
      if (quoted === undefined && /^\{\d+\+?\}$/.test(value)) {
        const afterTok = m.index + m[0].length;
        const nlMatch = /^[ \t]*\r?\n([^\r\n]{1,256})/.exec(text.slice(afterTok, afterTok + 264));
        if (nlMatch && nlMatch[1]) {
          const litStart = afterTok + nlMatch[0].length - nlMatch[1].length;
          pushCredential(out, litStart, nlMatch[1], 'PASSWORD', 'IMAP LOGIN literal password detected');
        }
        continue;
      }
      if (value.length < 4) continue;
      const start = m.index + m[0].length - value.length - (quoted !== undefined ? 1 : 0);
      pushCredential(out, start, value, 'PASSWORD', 'IMAP LOGIN password detected');
    }
    POP3_PASS_RE.lastIndex = 0;
    while ((m = POP3_PASS_RE.exec(text)) !== null) {
      const value = m[1]!.trim();
      if (!value || /^(?:ok|fail|failed|passed|skip|skipped|yes|no|true|false)$/i.test(value)) continue;
      const start = m.index + m[0].length - m[1]!.length;
      pushCredential(out, start, value, 'PASSWORD', 'POP3/FTP PASS credential detected');
    }
    SASL_AUTH_RE.lastIndex = 0;
    while ((m = SASL_AUTH_RE.exec(text)) !== null) {
      const value = m[1]!;
      const start = m.index + m[0].length - value.length;
      pushCredential(out, start, value, 'CREDENTIAL', 'SASL AUTH credential detected');
    }
    if (text.includes('UGFzc3dvcmQ6')) {
      SMTP_AUTH_LOGIN_PASS_RE.lastIndex = 0;
      while ((m = SMTP_AUTH_LOGIN_PASS_RE.exec(text)) !== null) {
        const value = m[1]!;
        const start = m.index + m[0].length - value.length;
        pushCredential(out, start, value, 'PASSWORD', 'SMTP AUTH LOGIN base64 password detected');
      }
    }
  }

  // Prose passwords: "my password is Hunter2!x9", "temporary+password+is+Hunter2%219"
  const lowerText = text.toLowerCase();
  if (lowerText.includes('password is ') || lowerText.includes('password+is+')) {
    PROSE_PASSWORD_RE.lastIndex = 0;
    while ((m = PROSE_PASSWORD_RE.exec(text)) !== null) {
      const value = m[1]!;
      // Require digit or punctuation/symbol so ordinary prose ("password is invalid") is ignored.
      if (!/[\d!@#$%^&*_+=~%-]/.test(value)) continue;
      if (isPlaceholderValue(value) || NON_SECRET_KV_LITERALS.has(value.toLowerCase())) continue;
      const start = m.index + m[0].lastIndexOf(value);
      pushCredential(out, start, value, 'PASSWORD', 'Prose password value detected');
    }
  }

  // `.netrc` format: space-separated `machine ... login ... password <value>`
  if (lowerText.includes('machine ') && lowerText.includes('password ')) {
    NETRC_PASSWORD_RE.lastIndex = 0;
    while ((m = NETRC_PASSWORD_RE.exec(text)) !== null) {
      const value = m[1]!;
      if (
        value === 'is' ||
        value === '=' ||
        value === ':' ||
        isPlaceholderValue(value) ||
        NON_SECRET_KV_LITERALS.has(value.toLowerCase())
      ) {
        continue;
      }
      const start = m.index + m[0].length - value.length;
      pushCredential(out, start, value, 'PASSWORD', '.netrc password detected');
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

/** <password>value</password>, <password><![CDATA[value]]></password>, <password value="..."/>, and SAML AttributeValue */
export function scanXmlFields(text: string, out: TextSpanMatch[]): void {
  if (text.includes('</')) {
    XML_FIELD_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = XML_FIELD_RE.exec(text)) !== null) {
      const key = m[1]!.slice(m[1]!.lastIndexOf(':') + 1);
      if (!isSensitiveJsonKey(key) && key.toLowerCase() !== 'nonce') continue;
      const raw = m[2]!;
      const rawStart = m.index + m[0].length - m[1]!.length - 3 - raw.length;
      if (raw.startsWith('<![CDATA[') && raw.endsWith(']]>')) {
        const inner = raw.slice(9, -3);
        if (inner.trim().length === 0) continue;
        pushCredential(out, rawStart + 9, inner, getSensitiveKeyPrefix(key), `Sensitive XML CDATA field "${key}" detected`);
        continue;
      }
      const value = raw.trim();
      const start = rawStart + raw.indexOf(value);
      pushCredential(out, start, value, key.toLowerCase() === 'nonce' ? 'NONCE' : getSensitiveKeyPrefix(key), `Sensitive XML field "${key}" detected`);
    }
    if (text.includes('AttributeValue')) {
      SAML_ATTR_RE.lastIndex = 0;
      while ((m = SAML_ATTR_RE.exec(text)) !== null) {
        const attrName = m[1]!;
        const value = m[2]!.trim();
        if (!value || !isSensitiveJsonKey(attrName)) continue;
        const valStart = m.index + m[0].lastIndexOf(value);
        pushCredential(out, valStart, value, getSensitiveKeyPrefix(attrName), `SAML attribute "${attrName}" detected`);
      }
    }
  }
  if (text.includes('/>') && text.includes('value=')) {
    XML_SELF_CLOSING_VALUE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = XML_SELF_CLOSING_VALUE_RE.exec(text)) !== null) {
      const key = m[1]!.slice(m[1]!.lastIndexOf(':') + 1);
      if (!isSensitiveJsonKey(key)) continue;
      const value = m[2] ?? m[3]!;
      const valStart = m.index + m[0].lastIndexOf(value);
      pushCredential(out, valStart, value, getSensitiveKeyPrefix(key), `Sensitive self-closing XML "${key}" detected`);
    }
  }
}

/** Passwords on a command line: --password value, mysql -pvalue, redis-cli -a value, docker login -p value, ldapsearch -w, sshpass -p, az login -p, curl -u */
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
  DB_CLIENT_PASSWORD_RE.lastIndex = 0;
  while ((m = DB_CLIENT_PASSWORD_RE.exec(text)) !== null) {
    const quoted = m[1] ?? m[2];
    const value = quoted ?? m[3] ?? m[4];
    if (!value || value.startsWith('$')) continue;
    const start = m.index + m[0].length - value.length - (quoted !== undefined ? 1 : 0);
    pushCredential(out, start, value, 'PASSWORD', 'Command-line password detected');
  }
  CURL_USER_RE.lastIndex = 0;
  while ((m = CURL_USER_RE.exec(text)) !== null) {
    const value = m[1]!;
    if (value.startsWith('$')) continue;
    pushCredential(out, m.index + m[0].length - value.length, value, 'CREDENTIAL', 'Command-line password detected');
  }
  for (const re of [REDIS_CLI_AUTH_RE, CONTAINER_LOGIN_PASS_RE, LDAP_BIND_PASS_RE, SSHPASS_RE, AZ_LOGIN_PASS_RE]) {
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
      const quoted = m[1] ?? m[2];
      const value = quoted ?? m[3];
      if (!value || value.startsWith('$')) continue;
      const start = m.index + m[0].length - value.length - (quoted === undefined ? 0 : 1);
      pushCredential(out, start, value, 'PASSWORD', 'Command-line password detected');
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
            if (val.length > 0 && !isPlaceholderValue(val) && !isBenignCookiePair(name, val)) {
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
