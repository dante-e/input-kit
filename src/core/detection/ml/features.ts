import type { Candidate } from './candidates.ts';
import { LETTER_PAIRS } from './letter-pairs.ts';

/** Column order is a contract: training and the browser must agree on it. */
export const FEATURE_NAMES = [
  'length',
  'digitRatio',
  'entropy',
  'transitions',
  'hexOnly',
  'keyHasSecretWord',
  'keyHasIdWord',
  'keyHasSafeWord',
  'slashesAndDots',
  'keyHasNameWord',
  'keyIsExplicit',
  'everydayWord',
  'oddLetters',
  'underscoreAndHyphen',
  'prefixedIdShape',
  'looksLikeCodeOrFile',
  'leadingZeroDigits',
  'lEndsQuote',
  'lEndsSlash',
  'lEndsEq',
  'lEndsBracket',
  'lEndsSpace',
  'rStartsQuote',
  'rStartsSlash',
  'rStartsBracket',
  'rStartsSpace',
  'rEmpty',
  'leftWordCount',
  'lastLeftWordLen',
  'uniqueCharRatio',
  'startsWithUpper',
  'isAllUpper',
  'upperRatio',
  'maxDigitRun',
  'maxLetterRun',
  'hasNonAscii',
  'isAlgoOrRef',
  'parentIsObject',
] as const;

export const KEY_PERSONAL = 1;
export const KEY_SECRET = 2;
export const KEY_ID = 4;
export const KEY_SAFE = 8;
export const KEY_NAME = 16;
export const KEY_CODE_FILE = 32;
export const KEY_OBJECT_PARENT = 64;
export const KEY_TOKEN_COUNT = 128;

const SECRET_WORDS = new Set([
  'auth', 'session', 'sess', 'token', 'secret', 'credential', 'cred', 'key',
  'signature', 'sig', 'sign', 'nonce', 'otp', 'salt', 'passphrase', 'apikey',
  'jwt', 'bearer', 'cookie', 'csrf', 'xsrf', 'password', 'passwd', 'pwd',
]);
/** Compound suffixes that reliably indicate a secret even without a separator, e.g. _wpnonce, authtoken. */
const SECRET_SUFFIXES = ['nonce', 'token', 'secret', 'passwd', 'password', 'credential'];
/** Personal and card details. Counted as secret words, and never cancelled by a safe word: postal_code. */
const PERSONAL_WORDS = new Set([
  'cvv', 'cvc', 'ccv', 'pin', 'zip', 'zipcode', 'postal', 'postcode',
  'phone', 'mobile', 'telephone', 'tel', 'telefono', 'whatsapp', 'cell',
  'expiry', 'expires', 'expiration', 'expmonth', 'expyear', 'validthru', 'exp',
  'dob', 'birth', 'birthdate', 'birthday', 'dateofbirth', 'geburtsdatum',
  'ssn', 'iban', 'mrn', 'passport', 'taxid', 'tin', 'claim', 'claimno',
  'sortcode', 'passcode', 'routing', 'areacode', 'driverslicense', 'dl',
  'swift', 'bic', 'biccode', 'nino', 'ninumber', 'nationalinsurance',
]);
const EXPIRES_TTL_PARTNERS = new Set(['in', 'amz', 'sec', 'secs', 'second', 'seconds', 'ms', 'ttl', 'at', 'after', 'token', 'session', 'cache']);
const NON_SECRET_KEY_PREFIXES = new Set(['foreign', 'primary', 'sort', 'cache', 'partition', 'routing', 'group', 'join', 'composite', 'unique', 'index']);
const SECRET_METADATA_SUFFIXES = new Set(['hint', 'header', 'policy', 'label', 'placeholder', 'description', 'tooltip', 'name', 'ref', 'arn', 'expiry', 'minlength', 'length']);
const ID_WORDS = new Set([
  'id', 'ref', 'reference', 'no', 'num', 'number', 'acct', 'account',
  'customer', 'cust', 'order', 'policy', 'invoice', 'member', 'user',
  'patient', 'claim', 'cart', 'payment', 'shipment', 'device', 'buyer',
  'transaction', 'trace', 'card', 'address', 'passport', 'tax', 'badge',
]);
const SAFE_WORDS = new Set([
  'version', 'ver', 'status', 'error', 'err', 'commit', 'type', 'mode',
  'code', 'ts', 'time', 'timestamp', 'date', 'at', 'build', 'duration', 'ms',
  'size', 'bytes', 'count', 'etag', 'checksum', 'sha', 'shasum', 'sha256',
  'sha384', 'sha512', 'revision', 'rev', 'container', 'image', 'pod', 'podname',
  'deployment', 'replica', 'replicaset', 'namespace', 'line', 'port',
  'fee', 'gross', 'amount', 'total', 'price', 'tax', 'currency', 'quantity',
  'agent', 'ua', 'method', 'ttl', 'integrity', 'digest', 'timeout', 'limit',
  'length', 'pid', 'tid', 'width', 'height', 'release', 'gpu', 'cpu', 'patch',
  'model', 'algorithm', 'stream', 'level', 'outcome', 'locale', 'display',
  'active', 'confirmed', 'estado', 'foreign', 'max', 'min', 'input', 'output',
  'prompt', 'completion', 'icd', 'icd10', 'icd9', 'dx', 'diagnosis',
  'primarydiagnosis', 'secondarydiagnosis', 'cpt', 'hcpcs', 'pair',
  'currencypair', 'fxpair', 'sku', 'cipher',
  'negotiated', 'proto', 'referrerpolicy', 'contentsecuritypolicy',
]);

/** Keys whose value is often a person's name, login, hostname, or place, with no digits in it. */
const NAME_WORDS = new Set([
  'user', 'username', 'login', 'logon', 'owner', 'customer', 'member',
  'buyer', 'recipient', 'principal', 'author', 'patient', 'applicant',
  'guest', 'driver', 'nurse', 'doctor', 'physician', 'clinician', 'surgeon',
  'reviewer', 'passenger', 'subscriber', 'assignee',
  'requester', 'approver', 'payer', 'sender', 'receiver', 'beneficiary',
  'candidate', 'employee', 'student', 'person', 'profile',
  'holder', 'signer', 'dependent', 'guardian', 'payee', 'cardholder',
  'firstname', 'lastname', 'surname', 'nickname', 'fullname', 'givenname', 'familyname', 'customername',
  'street', 'street1', 'street2', 'addr', 'address', 'address1', 'address2', 'billingaddress',
  'shippingaddress', 'mailingaddress', 'homeaddress', 'streetaddress', 'deliveryaddress',
  'physicaladdress',
  'line1', 'line2', 'city', 'town', 'hostname',
  // Common international PII field names
  'nombre', 'nome', 'apellido', 'prenom', 'prénom', 'nom', 'vorname', 'nachname',
  '姓名', '名字', '氏名', 'имя', 'фамилия', '이름', 'الاسم',
]);
const NON_STREET_ADDRESS_PREFIXES = new Set([
  'ip', 'mac', 'email', 'mail', 'memory', 'mem', 'return', 'base', 'load',
  'start', 'end', 'peer', 'remote', 'local', 'server', 'host', 'socket', 'bind',
]);
/** "name" or "id" alone is too vague, so it needs one of these beside it: first_name, login_id. */
const NAME_PARTNERS = new Set([
  'first', 'last', 'middle', 'full', 'given', 'family', 'display',
  'billing', 'shipping', 'card', 'holder', 'contact', 'user',
  'customer', 'member', 'account', 'login', 'owner', 'patient',
  'applicant', 'guest', 'driver', 'nurse', 'doctor', 'passenger',
  'subscriber', 'assignee', 'requester', 'approver', 'payer', 'sender',
  'receiver', 'beneficiary', 'candidate', 'employee', 'student', 'person',
  'profile', 'recipient', 'author', 'buyer', 'client',
]);
/** Parent nouns for JSON objects whose `name` is a thing/label, not a person. */
export const OBJECT_PARENT_WORDS = new Set([
  'product', 'service', 'project', 'package', 'item', 'category', 'plan',
  'theme', 'color', 'colour', 'store', 'shop', 'collection', 'font', 'palette',
  'module', 'brand', 'plugin', 'event', 'widget', 'header', 'role', 'currency',
  'country', 'region', 'zone', 'stage', 'step', 'image', 'container', 'cluster',
  'namespace', 'pod', 'deployment', 'replica', 'replicaset', 'queue', 'topic', 'bucket', 'table', 'schema', 'database', 'column',
  'field', 'metric', 'alert', 'rule', 'policy', 'app', 'application', 'component',
  'library', 'repo', 'repository', 'branch', 'tag', 'release', 'version', 'channel',
  'group', 'team', 'department', 'workspace', 'env', 'environment', 'tier', 'level',
  'template', 'layout', 'style', 'icon', 'asset', 'route', 'endpoint', 'workflow',
  'pipeline', 'command', 'tool', 'feature', 'flag', 'experiment', 'variant',
  'campaign', 'promo', 'coupon', 'discount', 'sku', 'offer', 'bundle', 'catalog',
  'menu', 'page', 'view', 'screen', 'tab', 'section', 'block', 'button', 'link',
  'badge', 'label', 'chip', 'modal', 'dialog', 'toast', 'banner', 'chart', 'graph',
  'report', 'dashboard', 'browser', 'platform', 'runtime', 'language', 'locale',
  'timezone', 'bank', 'network', 'carrier', 'provider', 'vendor', 'company',
  'organization', 'org', 'business', 'enterprise', 'merchant', 'publisher',
  'manufacturer', 'supplier', 'status', 'state',
  'type', 'kind', 'format', 'codec', 'driver_name', 'engine', 'model', 'action',
  'task', 'job', 'option', 'setting', 'config', 'file', 'folder', 'dir', 'path',
  'method', 'error', 'exception', 'log', 'span', 'trace', 'title', 'summary', 'description',
  'result', 'text', 'note', 'response', 'msg', 'message',
]);
/** Words that often follow "user", "owner", "for", or "by" in a log without naming anyone. */
const EVERYDAY_WORDS = new Set(
  ('a an and are as at be been being but by can cannot could did do does for from go had has have he if in into io ip is it its js may me might must my no not of off ok on or os out py rb ' +
    'should so than that the their then this to ts ui up us under was we were when which while who will with without would you your ' +
    'about accessed account accounts action active added address after again against agent all already any api app assignment assignments attempt attempted auth authenticated authentication authorization authorized ' +
    'back backup batch before below benefits between billing blocked both build button cache called canceled cancelled cart changed chauthtok check checked checkout clicked close closed code commit committed completed config configuration confirmed confirmado connect connected connection content context count created creation credentials ' +
    'data date days db debug default delay deleted demo denied deploy deployed details dev develop disabled disconnect disconnected disk down during ' +
    'each echo editor email empty enabled end entered error estado etc event events every example exists expired external failed failure false fatal fetch fetching field file filtered finished first flag flags for format found ' +
    'get got group guard guest has having health heads here host hours html http https id ids import inactive index info init input insert internal invalid interval invited item items job join joined json ' +
    'key last latency left length limit line list load loaded loading local locked logged login logout lookup lost ' +
    'made main management masked master max memory menu message metric metrics min minutes missing mode model modified more most ' +
    'name network new next node nodes none notice now null object offset once only open opened option options order other over ' +
    'page panic password path per period permission permissions phase placeholder plain policy port portal preferences prev previous primary private process production profile public ' +
    'query queue ran range rate read reason received record redacted refs registered registration rejected remote removed reported request requested response result results retries retry role roles rollback run ' +
    'same sample save saved saving search second seconds select selected send sending sent sensitive server service session sessions setting settings signed size some stage staging start started state static status step stop stopped store submitted succeeded success sum sync ' +
    'table task test text there third thread through time timeout timestamp token total tried true type undefined unknown unlocked update updated upgrade uri url used user username users using valid validation value values verified version via viewer visited warn warning where window worker write xml')
    .split(' '),
);

const FILE_EXTENSIONS = new Set([
  'html', 'htm', 'js', 'ts', 'jsx', 'tsx', 'css', 'scss', 'json', 'xml', 'php', 'py',
  'go', 'java', 'rb', 'kt', 'rs', 'cpp', 'hpp', 'png', 'jpg', 'jpeg', 'gif', 'svg',
  'ico', 'webp', 'jar', 'war', 'conf', 'cfg', 'ini', 'txt', 'log', 'yml', 'yaml',
  'toml', 'sql', 'csv', 'map', 'pdf', 'md', 'sh', 'class', 'zip', 'gz', 'tar', 'woff', 'woff2',
]);

let MAX_EVERYDAY_LEN = 0;
for (const w of EVERYDAY_WORDS) if (w.length > MAX_EVERYDAY_LEN) MAX_EVERYDAY_LEN = w.length;

/** Bitmask of valid final lowercase letters (a-z) for any key that could match hasNameWord. */
export let NAME_KEY_END_CHAR_MASK = 1 << (115 - 97); // 's' for plurals
for (const w of NAME_WORDS) {
  const c = w.charCodeAt(w.length - 1);
  if (c >= 97 && c <= 122) NAME_KEY_END_CHAR_MASK |= 1 << (c - 97);
}
NAME_KEY_END_CHAR_MASK |= 1 << (101 - 97); // 'e' for *name
NAME_KEY_END_CHAR_MASK |= 1 << (100 - 97); // 'd' for *id

/** A place in code, such as auth.go:206. */
const CODE_FILE_RE = /\.(?:go|java|kt|scala|py|rb|php|js|ts|c|cc|cpp|rs|cs)$/;

/** Lookup tables for ASCII character classification, vowels, and entropy. */
const CHAR_CLASS = new Uint8Array(128);
const IS_HEX = new Uint8Array(128);
const IS_VOWEL = new Uint8Array(128);
for (let c = 48; c <= 57; c++) {
  CHAR_CLASS[c] = 1;
  IS_HEX[c] = 1;
}
for (let c = 97; c <= 122; c++) {
  CHAR_CLASS[c] = 2;
  if (c <= 102) IS_HEX[c] = 1;
}
for (let c = 65; c <= 90; c++) {
  CHAR_CLASS[c] = 3;
  if (c <= 70) IS_HEX[c] = 1;
}
for (const ch of 'aeiouyAEIOUY') IS_VOWEL[ch.charCodeAt(0)] = 1;

const LETTER_PAIR_SCORE = new Uint8Array(676);
for (let i = 0; i < 676; i++) LETTER_PAIR_SCORE[i] = LETTER_PAIRS.charCodeAt(i) - 48;

const MAX_TABLE_LEN = 128;
const LOG2_TABLE = new Float64Array(MAX_TABLE_LEN + 1);
const N_LOG2_N = new Float64Array(MAX_TABLE_LEN + 1);
for (let n = 1; n <= MAX_TABLE_LEN; n++) {
  const l = Math.log2(n);
  LOG2_TABLE[n] = l;
  N_LOG2_N[n] = n * l;
}

// Reusable scratch buffers for ASCII Shannon entropy (single-threaded JS).
const asciiCounts = new Uint16Array(128);
const asciiTouched = new Uint8Array(128);

/** merchantAuthRef, merchant_auth_ref and MERCHANT-AUTH-REF all become [merchant, auth, ref]. */
export function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_.-]+/)
    .filter(Boolean);
}

/** Also matches simple plurals, since paths use them: /customers/123. */
const includes = (set: Set<string>, words: string[]): boolean =>
  words.some((w) => set.has(w) || (w.endsWith('s') && set.has(w.slice(0, -1))) || (w.endsWith('es') && set.has(w.slice(0, -2))) || (w.endsWith('ies') && set.has(w.slice(0, -3) + 'y')));

const hasSecretSuffix = (words: string[]): boolean =>
  words.some((w) => w.length >= 6 && !w.startsWith('not') && SECRET_SUFFIXES.some((s) => w.endsWith(s)));

export const hasPersonalWord = (words: string[]): boolean => {
  // expires_in, expiresIn, X-Amz-Expires, token_expiry are TTL durations in seconds, not card expiry dates.
  const isExpiryTtl =
    (words.includes('expires') || words.includes('expiry')) && words.some((w) => EXPIRES_TTL_PARTNERS.has(w));
  const filtered = isExpiryTtl ? words.filter((w) => w !== 'expires' && w !== 'expiry') : words;
  return (
    includes(PERSONAL_WORDS, filtered) ||
    (filtered.length >= 2 && PERSONAL_WORDS.has(filtered.join('')))
  );
};
export const hasSecretWord = (words: string[]): boolean => {
  if (words.length >= 2 && words.at(-1) === 'key' && NON_SECRET_KEY_PREFIXES.has(words[0]!)) {
    return false;
  }
  if (words.length >= 2 && SECRET_METADATA_SUFFIXES.has(words.at(-1)!)) {
    return false;
  }
  if (words.length >= 2 && words[0] === 'existing' && words.at(-1) === 'secret') {
    return false;
  }
  if (words.length >= 2 && words[0] === 'password' && words.at(-1) === 'key') {
    return false;
  }
  return includes(SECRET_WORDS, words) || hasSecretSuffix(words) || hasPersonalWord(words);
};
export const hasIdWord = (words: string[]): boolean => includes(ID_WORDS, words);
export const hasSafeWord = (words: string[]): boolean => includes(SAFE_WORDS, words);

/** Only the end of a key counts: account_owner and login_id are names, user_agent and UserService are not. */
export const hasNameWord = (words: string[]): boolean => {
  const last = words.at(-1);
  if (!last) return false;
  if (last === 'address' && NON_STREET_ADDRESS_PREFIXES.has(words.at(-2) ?? '')) return false;
  if (includes(NAME_WORDS, [last])) return true;
  if ((last === 'name' || last === 'id') && NAME_PARTNERS.has(words.at(-2) ?? '')) return true;
  if (
    (last === 'name' || last === 'id') &&
    words.length >= 2 &&
    includes(NAME_PARTNERS, [words.at(-2)!])
  ) {
    return true;
  }
  return false;
};
export const isObjectParentKey = (words: string[]): boolean => {
  if (words.length === 0) return false;
  const last = words.at(-1)!;
  if (last === 'name' && words.length >= 2) {
    return includes(OBJECT_PARENT_WORDS, [words.at(-2)!]);
  }
  return words.length === 1 && includes(OBJECT_PARENT_WORDS, [last]);
};
export const isEverydayWord = (value: string): boolean =>
  value.length <= MAX_EVERYDAY_LEN && EVERYDAY_WORDS.has(value.toLowerCase());

const keyFlagsCache = new Map<string, number>();

/** Cached bitmask of key word categories, avoiding repeated regex/split per token. */
export function getKeyFlags(key: string): number {
  if (key.length === 0) return 0;
  const cached = keyFlagsCache.get(key);
  if (cached !== undefined) return cached;
  const words = keyWords(key);
  let flags = 0;
  if (hasPersonalWord(words)) flags |= KEY_PERSONAL | KEY_SECRET;
  else if (hasSecretWord(words)) flags |= KEY_SECRET;
  if (hasIdWord(words)) flags |= KEY_ID;
  if (hasSafeWord(words)) flags |= KEY_SAFE;
  if (hasNameWord(words)) flags |= KEY_NAME;
  if (CODE_FILE_RE.test(key)) flags |= KEY_CODE_FILE;
  if (isObjectParentKey(words) && (flags & KEY_NAME) === 0) flags |= KEY_OBJECT_PARENT;
  if (words.at(-1) === 'tokens') flags |= KEY_TOKEN_COUNT;
  if (keyFlagsCache.size >= 4096) keyFlagsCache.clear();
  keyFlagsCache.set(key, flags);
  return flags;
}

/**
 * How unusual the letter pairs in part of `text` are, 0 to 9: about 1 for English,
 * 4 or more for random letters. Reads `text` in place, without a slice.
 */
export function oddLettersSlice(text: string, start: number, end: number): number {
  let sum = 0;
  let pairs = 0;
  let prevCh = text.charCodeAt(start);
  let prevCls = prevCh < 128 ? CHAR_CLASS[prevCh]! : 0;
  for (let i = start + 1; i < end; i++) {
    const ch = text.charCodeAt(i);
    const cls = ch < 128 ? CHAR_CLASS[ch]! : 0;
    // A small letter then a capital starts a new word, as in OrderService.
    if (cls >= 2 && prevCls >= 2 && !(prevCls === 2 && cls === 3)) {
      sum += LETTER_PAIR_SCORE[((prevCh | 32) - 97) * 26 + ((ch | 32) - 97)]!;
      pairs++;
    }
    prevCh = ch;
    prevCls = cls;
  }
  // Too few pairs say nothing: the AH in AH01617 is not odd.
  return pairs < 4 ? 0 : sum / pairs;
}

function entropyFallback(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / value.length) * Math.log2(n / value.length);
  return bits;
}

const ALGO_OR_REF_RE = /^(?:sha(?:256|384|512)[-:][A-Za-z0-9+/=_-]{12,}|md5:[0-9a-f]{16,}|refs\/(?:heads|tags|remotes)\/)/i;

/** Single-pass feature extraction into a caller-supplied array or Float32Array. */
export function extractFeaturesInto(
  value: string,
  keyFlags: number,
  explicit: boolean,
  out: Float32Array | number[],
  lText = '',
  lStart = 0,
  lEnd = 0,
  rText = '',
  rStart = 0,
  rEnd = 0,
): void {
  const len = value.length;
  let digits = 0;
  let lower = 0;
  let upper = 0;
  let vowels = 0;
  let transitions = 0;
  let slashesAndDots = 0;
  let underscores = 0;
  let hyphens = 0;
  let firstUnderscore = -1;
  let lastDot = -1;
  let prefixAllLower = true;
  let suffixHasUpper = false;
  let suffixHasLower = false;
  let suffixHasDigit = false;
  let hasCamelStep = false;
  let hexOnly = len > 0 ? 1 : 0;
  let oddSum = 0;
  let oddPairs = 0;
  let prevCh = 0;
  let prevCls = 0;
  let touchedCount = 0;
  let asciiOnly = len <= MAX_TABLE_LEN;
  let hasNonAscii = 0;
  let curDigitRun = 0;
  let maxDigitRun = 0;
  let curLetterRun = 0;
  let maxLetterRun = 0;

  for (let i = 0; i < len; i++) {
    const ch = value.charCodeAt(i);
    let cls: number;
    if (ch < 128) {
      cls = CHAR_CLASS[ch]!;
      if (hexOnly && IS_HEX[ch] === 0) hexOnly = 0;
      if (IS_VOWEL[ch] === 1) vowels++;
      if (asciiOnly) {
        const prev = asciiCounts[ch]!;
        if (prev === 0) asciiTouched[touchedCount++] = ch;
        asciiCounts[ch] = prev + 1;
      }
    } else {
      cls = 0;
      hexOnly = 0;
      asciiOnly = false;
      hasNonAscii = 1;
    }

    if (cls === 1) {
      digits++;
      curDigitRun++;
      if (curDigitRun > maxDigitRun) maxDigitRun = curDigitRun;
      curLetterRun = 0;
      if (firstUnderscore >= 0) suffixHasDigit = true;
      else prefixAllLower = false;
    } else if (cls === 2) {
      lower++;
      curLetterRun++;
      if (curLetterRun > maxLetterRun) maxLetterRun = curLetterRun;
      curDigitRun = 0;
      if (firstUnderscore >= 0) suffixHasLower = true;
    } else if (cls === 3) {
      upper++;
      curLetterRun++;
      if (curLetterRun > maxLetterRun) maxLetterRun = curLetterRun;
      curDigitRun = 0;
      if (firstUnderscore >= 0) suffixHasUpper = true;
      else prefixAllLower = false;
    } else {
      curDigitRun = 0;
      curLetterRun = 0;
      if (ch === 46) {
        slashesAndDots++;
        lastDot = i;
      } else if (ch === 47) {
        slashesAndDots++;
      } else if (ch === 95) {
        underscores++;
        if (firstUnderscore < 0) firstUnderscore = i;
      } else if (ch === 45) {
        hyphens++;
      }
      if (firstUnderscore < 0) prefixAllLower = false;
    }

    if (i > 0) {
      if (cls !== prevCls) transitions++;
      if (prevCls === 2 && cls === 3) hasCamelStep = true;
      if (cls >= 2 && prevCls >= 2 && !(prevCls === 2 && cls === 3)) {
        oddSum += LETTER_PAIR_SCORE[((prevCh | 32) - 97) * 26 + ((ch | 32) - 97)]!;
        oddPairs++;
      }
    }
    prevCh = ch;
    prevCls = cls;
  }

  let ent: number;
  let uniqueChars: number;
  if (asciiOnly) {
    uniqueChars = touchedCount;
    let nLogSum = 0;
    for (let i = 0; i < touchedCount; i++) {
      const idx = asciiTouched[i]!;
      nLogSum += N_LOG2_N[asciiCounts[idx]!]!;
      asciiCounts[idx] = 0;
    }
    ent = len > 0 ? LOG2_TABLE[len]! - nLogSum / len : 0;
  } else {
    for (let i = 0; i < touchedCount; i++) asciiCounts[asciiTouched[i]!] = 0;
    const uniq = new Set<string>();
    for (const ch of value) uniq.add(ch);
    uniqueChars = uniq.size;
    ent = entropyFallback(value);
  }

  const letters = lower + upper;
  // Prefixed random ID shape: 2-6 lowercase letters + '_' + >=4-char suffix with digits or mixed case.
  const suffixLen = firstUnderscore >= 0 ? len - firstUnderscore - 1 : 0;
  const prefixedIdShape =
    underscores >= 1 &&
    underscores <= 2 &&
    slashesAndDots === 0 &&
    firstUnderscore >= 2 &&
    firstUnderscore <= 6 &&
    prefixAllLower &&
    suffixLen >= 4 &&
    (suffixHasDigit || (suffixHasUpper && suffixHasLower))
      ? 1
      : 0;

  // Code, file, constant, or SQL identifier shapes that commonly trigger false alarms.
  let looksLikeCodeOrFile = 0;
  if (lastDot > 0 && len - lastDot - 1 >= 2 && len - lastDot - 1 <= 5) {
    if (FILE_EXTENSIONS.has(value.slice(lastDot + 1).toLowerCase())) looksLikeCodeOrFile = 1;
  }
  if (!looksLikeCodeOrFile && digits === 0 && lower === 0 && upper > 0 && underscores >= 1) {
    // SCREAMING_SNAKE_CASE constant, e.g. YARN_AM_RM_TOKEN
    looksLikeCodeOrFile = 1;
  }
  if (
    !looksLikeCodeOrFile &&
    digits === 0 &&
    hasCamelStep &&
    letters === len &&
    letters >= 4 &&
    vowels * 5 >= letters
  ) {
    // camelCase or PascalCase identifier, e.g. updatePassword, WooCommerce
    looksLikeCodeOrFile = 1;
  }
  if (
    !looksLikeCodeOrFile &&
    len <= 5 &&
    lower === 1 &&
    upper === 0 &&
    underscores === 1 &&
    digits === len - 2 &&
    value.charCodeAt(0) >= 97 &&
    value.charCodeAt(0) <= 122
  ) {
    // Short SQL table alias like u1_0, r1_1
    looksLikeCodeOrFile = 1;
  }
  if (!looksLikeCodeOrFile && lastDot > 0 && underscores >= 1 && lastDot < len - 3) {
    // Dotted SQL/code column like r1_0.role_id (after dot: lowercase letters and underscore)
    let afterDotCol = false;
    let validAfter = true;
    for (let i = lastDot + 1; i < len; i++) {
      const c = value.charCodeAt(i);
      if (c === 95) afterDotCol = true;
      else if (c < 97 || c > 122) {
        validAfter = false;
        break;
      }
    }
    if (validAfter && afterDotCol) looksLikeCodeOrFile = 1;
  }

  // Context boundary & word features (O(1) slice scan, zero allocations)
  const lLast = lEnd > lStart ? lText.charCodeAt(lEnd - 1) : -1;
  const rFirst = rEnd > rStart ? rText.charCodeAt(rStart) : -1;
  let leftWordCount = 0;
  let lastLeftWordLen = 0;
  let inWord = false;
  let curWordLen = 0;
  for (let i = lStart; i < lEnd; i++) {
    const c = lText.charCodeAt(i);
    const isAlpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c >= 128;
    if (isAlpha) {
      if (!inWord) {
        inWord = true;
        leftWordCount++;
        curWordLen = 1;
      } else {
        curWordLen++;
      }
    } else if (inWord) {
      inWord = false;
      lastLeftWordLen = curWordLen;
    }
  }
  if (inWord) lastLeftWordLen = curWordLen;

  // Numeric LLM token counts (input_tokens: 512, max_tokens: 4096, tokens: 600) are safe metrics, not secrets.
  const isNumericTokenCount = (keyFlags & KEY_TOKEN_COUNT) !== 0 && digits === len;
  const isAlgoOrRef = ALGO_OR_REF_RE.test(value) ? 1 : 0;

  out[0] = len;
  out[1] = len > 0 ? digits / len : 0;
  out[2] = ent;
  out[3] = len > 0 ? transitions / len : 0;
  out[4] = hexOnly;
  out[5] = !isNumericTokenCount && (keyFlags & KEY_SECRET) !== 0 ? 1 : 0;
  out[6] = (keyFlags & KEY_ID) !== 0 ? 1 : 0;
  out[7] =
    isNumericTokenCount || ((keyFlags & KEY_PERSONAL) === 0 && (keyFlags & (KEY_SAFE | KEY_CODE_FILE)) !== 0)
      ? 1
      : 0;
  out[8] = slashesAndDots;
  out[9] = (keyFlags & KEY_NAME) !== 0 ? 1 : 0;
  out[10] = explicit ? 1 : 0;
  out[11] = letters === len && len <= MAX_EVERYDAY_LEN && EVERYDAY_WORDS.has(value.toLowerCase()) ? 1 : 0;
  out[12] = oddPairs < 4 ? 0 : oddSum / oddPairs;
  out[13] = underscores + hyphens;
  out[14] = prefixedIdShape;
  out[15] = looksLikeCodeOrFile;
  out[16] = len >= 5 && digits === len && value.charCodeAt(0) === 48 ? 1 : 0;
  out[17] = lLast === 34 || lLast === 39 ? 1 : 0;
  out[18] = lLast === 47 ? 1 : 0;
  out[19] = lLast === 61 ? 1 : 0;
  out[20] = lLast === 91 || lLast === 40 ? 1 : 0;
  out[21] = lLast === 32 ? 1 : 0;
  out[22] = rFirst === 34 || rFirst === 39 ? 1 : 0;
  out[23] = rFirst === 47 ? 1 : 0;
  out[24] = rFirst === 93 || rFirst === 41 ? 1 : 0;
  out[25] = rFirst === 32 ? 1 : 0;
  out[26] = rFirst === -1 ? 1 : 0;
  out[27] = leftWordCount;
  out[28] = lastLeftWordLen;
  out[29] = len > 0 ? uniqueChars / len : 0;
  out[30] = len > 0 && value.charCodeAt(0) >= 65 && value.charCodeAt(0) <= 90 ? 1 : 0;
  out[31] = upper > 0 && lower === 0 && upper === letters ? 1 : 0;
  out[32] = len > 0 ? upper / len : 0;
  out[33] = maxDigitRun;
  out[34] = maxLetterRun;
  out[35] = hasNonAscii;
  out[36] = isAlgoOrRef;
  out[37] = (keyFlags & KEY_OBJECT_PARENT) !== 0 ? 1 : 0;
}

/** Turn a candidate into the row of numbers the model sees. It never sees the text. */
export function extractFeatures({
  value,
  key,
  explicit,
  leftCtx = '',
  rightCtx = '',
}: Pick<Candidate, 'value' | 'key' | 'explicit'> & Partial<Pick<Candidate, 'leftCtx' | 'rightCtx'>>): number[] {
  const out = new Array<number>(FEATURE_NAMES.length);
  extractFeaturesInto(
    value,
    getKeyFlags(key),
    explicit,
    out,
    leftCtx,
    0,
    leftCtx.length,
    rightCtx,
    0,
    rightCtx.length,
  );
  return out;
}
