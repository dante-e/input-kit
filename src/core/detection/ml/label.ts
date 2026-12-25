import type { FindingCategory } from '../../types.ts';
import { ID_PREFIX_LABELS, getIdentifierKeyPrefix } from '../rules.ts';
import {
  KEY_ID,
  KEY_NAME,
  KEY_PERSONAL,
  KEY_SECRET,
  keyWords,
} from './features.ts';

export interface MlLabel {
  category: FindingCategory;
  labelPrefix: string;
}

/** Extra common API / payment ID prefixes beyond ID_PREFIX_LABELS in rules.ts. */
const EXTRA_VALUE_PREFIXES: Record<string, MlLabel> = {
  CH: { category: 'identifier', labelPrefix: 'CHARGE' },
  PI: { category: 'identifier', labelPrefix: 'PAYMENT' },
  PM: { category: 'identifier', labelPrefix: 'PAYMENT' },
  CUS: { category: 'identifier', labelPrefix: 'CUSTOMER' },
  IN: { category: 'identifier', labelPrefix: 'INVOICE' },
  MBR: { category: 'identifier', labelPrefix: 'MEMBER' },
  CARD: { category: 'identifier', labelPrefix: 'CARD' },
  EVT: { category: 'identifier', labelPrefix: 'EVENT' },
  TOK: { category: 'possible_credential', labelPrefix: 'TOKEN' },
  SK: { category: 'possible_credential', labelPrefix: 'API_KEY' },
  PK: { category: 'possible_credential', labelPrefix: 'API_KEY' },
  WC: { category: 'identifier', labelPrefix: 'ORDER' },
};

const PERSONAL_WORD_LABELS: Record<string, MlLabel> = {
  cvv: { category: 'possible_credential', labelPrefix: 'CVV' },
  cvc: { category: 'possible_credential', labelPrefix: 'CVV' },
  ccv: { category: 'possible_credential', labelPrefix: 'CVV' },
  pin: { category: 'possible_credential', labelPrefix: 'PIN' },
  zip: { category: 'identifier', labelPrefix: 'POSTAL' },
  zipcode: { category: 'identifier', labelPrefix: 'POSTAL' },
  postal: { category: 'identifier', labelPrefix: 'POSTAL' },
  postcode: { category: 'identifier', labelPrefix: 'POSTAL' },
  phone: { category: 'phone', labelPrefix: 'PHONE' },
  mobile: { category: 'phone', labelPrefix: 'PHONE' },
  telephone: { category: 'phone', labelPrefix: 'PHONE' },
  tel: { category: 'phone', labelPrefix: 'PHONE' },
  telefono: { category: 'phone', labelPrefix: 'PHONE' },
  whatsapp: { category: 'phone', labelPrefix: 'PHONE' },
  cell: { category: 'phone', labelPrefix: 'PHONE' },
  expiry: { category: 'possible_credential', labelPrefix: 'EXPIRY' },
  expires: { category: 'possible_credential', labelPrefix: 'EXPIRY' },
  expiration: { category: 'possible_credential', labelPrefix: 'EXPIRY' },
  exp: { category: 'possible_credential', labelPrefix: 'EXPIRY' },
  expmonth: { category: 'possible_credential', labelPrefix: 'EXPIRY' },
  expyear: { category: 'possible_credential', labelPrefix: 'EXPIRY' },
  validthru: { category: 'possible_credential', labelPrefix: 'EXPIRY' },
  dob: { category: 'identifier', labelPrefix: 'DOB' },
  birth: { category: 'identifier', labelPrefix: 'DOB' },
  birthdate: { category: 'identifier', labelPrefix: 'DOB' },
  birthday: { category: 'identifier', labelPrefix: 'DOB' },
  dateofbirth: { category: 'identifier', labelPrefix: 'DOB' },
  geburtsdatum: { category: 'identifier', labelPrefix: 'DOB' },
  ssn: { category: 'possible_credential', labelPrefix: 'SSN' },
  nino: { category: 'identifier', labelPrefix: 'NINO' },
  ninumber: { category: 'identifier', labelPrefix: 'NINO' },
  nationalinsurance: { category: 'identifier', labelPrefix: 'NINO' },
  iban: { category: 'possible_credential', labelPrefix: 'IBAN' },
  mrn: { category: 'identifier', labelPrefix: 'MRN' },
  dl: { category: 'identifier', labelPrefix: 'ID' },
  driverslicense: { category: 'identifier', labelPrefix: 'ID' },
  sortcode: { category: 'identifier', labelPrefix: 'BANK_CODE' },
  routing: { category: 'identifier', labelPrefix: 'BANK_CODE' },
  swift: { category: 'identifier', labelPrefix: 'BANK_CODE' },
  bic: { category: 'identifier', labelPrefix: 'BANK_CODE' },
  biccode: { category: 'identifier', labelPrefix: 'BANK_CODE' },
  passcode: { category: 'possible_credential', labelPrefix: 'PASSCODE' },
};

const SECRET_WORD_LABELS: Record<string, string> = {
  password: 'PASSWORD',
  passwd: 'PASSWORD',
  pwd: 'PASSWORD',
  passphrase: 'PASSWORD',
  session: 'SESSION',
  sess: 'SESSION',
  token: 'TOKEN',
  jwt: 'TOKEN',
  bearer: 'TOKEN',
  otp: 'OTP',
  csrf: 'TOKEN',
  xsrf: 'TOKEN',
  nonce: 'NONCE',
  signature: 'SIGNATURE',
  sig: 'SIGNATURE',
  sign: 'SIGNATURE',
  salt: 'SALT',
  cookie: 'COOKIE',
  apikey: 'API_KEY',
  key: 'KEY',
  auth: 'AUTH',
  credential: 'CREDENTIAL',
  cred: 'CREDENTIAL',
  secret: 'SECRET',
};

const NAME_WORD_LABELS: Record<string, MlLabel> = {
  hostname: { category: 'hostname', labelPrefix: 'HOST' },
  host: { category: 'hostname', labelPrefix: 'HOST' },
  node: { category: 'hostname', labelPrefix: 'HOST' },
  city: { category: 'identifier', labelPrefix: 'CITY' },
  town: { category: 'identifier', labelPrefix: 'CITY' },
  street: { category: 'identifier', labelPrefix: 'ADDRESS' },
  street1: { category: 'identifier', labelPrefix: 'ADDRESS' },
  street2: { category: 'identifier', labelPrefix: 'ADDRESS' },
  addr: { category: 'identifier', labelPrefix: 'ADDRESS' },
  address: { category: 'identifier', labelPrefix: 'ADDRESS' },
  address1: { category: 'identifier', labelPrefix: 'ADDRESS' },
  address2: { category: 'identifier', labelPrefix: 'ADDRESS' },
  line1: { category: 'identifier', labelPrefix: 'ADDRESS' },
  line2: { category: 'identifier', labelPrefix: 'ADDRESS' },
  user: { category: 'identifier', labelPrefix: 'USER' },
  username: { category: 'identifier', labelPrefix: 'USER' },
  login: { category: 'identifier', labelPrefix: 'USER' },
  logon: { category: 'identifier', labelPrefix: 'USER' },
  owner: { category: 'identifier', labelPrefix: 'USER' },
  author: { category: 'identifier', labelPrefix: 'USER' },
  principal: { category: 'identifier', labelPrefix: 'USER' },
  customer: { category: 'identifier', labelPrefix: 'CUSTOMER' },
  buyer: { category: 'identifier', labelPrefix: 'CUSTOMER' },
  member: { category: 'identifier', labelPrefix: 'MEMBER' },
  patient: { category: 'identifier', labelPrefix: 'PATIENT' },
  assignee: { category: 'identifier', labelPrefix: 'USER' },
  applicant: { category: 'identifier', labelPrefix: 'NAME' },
  driver: { category: 'identifier', labelPrefix: 'NAME' },
  physician: { category: 'identifier', labelPrefix: 'NAME' },
  clinician: { category: 'identifier', labelPrefix: 'NAME' },
  surgeon: { category: 'identifier', labelPrefix: 'NAME' },
  reviewer: { category: 'identifier', labelPrefix: 'NAME' },
  guest: { category: 'identifier', labelPrefix: 'NAME' },
  passenger: { category: 'identifier', labelPrefix: 'NAME' },
  employee: { category: 'identifier', labelPrefix: 'NAME' },
  student: { category: 'identifier', labelPrefix: 'NAME' },
  person: { category: 'identifier', labelPrefix: 'NAME' },
  recipient: { category: 'identifier', labelPrefix: 'NAME' },
  payee: { category: 'identifier', labelPrefix: 'NAME' },
  cardholder: { category: 'identifier', labelPrefix: 'NAME' },
  customername: { category: 'identifier', labelPrefix: 'NAME' },
  firstname: { category: 'identifier', labelPrefix: 'NAME' },
  lastname: { category: 'identifier', labelPrefix: 'NAME' },
  surname: { category: 'identifier', labelPrefix: 'NAME' },
  fullname: { category: 'identifier', labelPrefix: 'NAME' },
  nickname: { category: 'identifier', labelPrefix: 'NAME' },
  nombre: { category: 'identifier', labelPrefix: 'NAME' },
  nome: { category: 'identifier', labelPrefix: 'NAME' },
  apellido: { category: 'identifier', labelPrefix: 'NAME' },
  prenom: { category: 'identifier', labelPrefix: 'NAME' },
  prénom: { category: 'identifier', labelPrefix: 'NAME' },
  nom: { category: 'identifier', labelPrefix: 'NAME' },
  vorname: { category: 'identifier', labelPrefix: 'NAME' },
  nachname: { category: 'identifier', labelPrefix: 'NAME' },
  姓名: { category: 'identifier', labelPrefix: 'NAME' },
  名字: { category: 'identifier', labelPrefix: 'NAME' },
  氏名: { category: 'identifier', labelPrefix: 'NAME' },
  имя: { category: 'identifier', labelPrefix: 'NAME' },
  фамилия: { category: 'identifier', labelPrefix: 'NAME' },
  이름: { category: 'identifier', labelPrefix: 'NAME' },
  الاسم: { category: 'identifier', labelPrefix: 'NAME' },
  name: { category: 'identifier', labelPrefix: 'NAME' },
};

const ID_WORD_LABELS: Record<string, string> = {
  order: 'ORDER',
  customer: 'CUSTOMER',
  cust: 'CUSTOMER',
  account: 'ACCOUNT',
  acct: 'ACCOUNT',
  user: 'USER',
  invoice: 'INVOICE',
  member: 'MEMBER',
  payment: 'PAYMENT',
  charge: 'CHARGE',
  transaction: 'TXN',
  txn: 'TXN',
  trace: 'TRACE',
  span: 'TRACE',
  parent: 'TRACE',
  correlation: 'TRACE',
  shipment: 'SHIPMENT',
  cart: 'CART',
  device: 'DEVICE',
  patient: 'PATIENT',
  policy: 'POLICY',
  claim: 'CLAIM',
  card: 'CARD',
  address: 'ADDRESS',
  buyer: 'CUSTOMER',
  subscription: 'SUBSCRIPTION',
  client: 'CLIENT',
  tenant: 'TENANT',
  session: 'SESSION',
  request: 'REQ',
};

function singular(w: string): string {
  if (w.endsWith('es') && w.length > 3) return w.slice(0, -2);
  if (w.endsWith('s') && w.length > 2) return w.slice(0, -1);
  return w;
}

function lookupWord<T>(map: Record<string, T>, words: string[]): T | undefined {
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i]!;
    const hit = map[w] ?? (w.endsWith('s') ? map[w.slice(0, -1)] : undefined) ?? (w.endsWith('es') ? map[w.slice(0, -2)] : undefined);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function labelFromValuePrefix(value: string): MlLabel | undefined {
  const sep = value.indexOf('_');
  if (sep < 2 || sep > 6) return undefined;
  const rawPrefix = value.slice(0, sep);
  if (!/^[A-Za-z]+$/.test(rawPrefix)) return undefined;
  const upper = rawPrefix.toUpperCase();
  const extra = EXTRA_VALUE_PREFIXES[upper];
  if (extra) return extra;
  const rulePrefix = ID_PREFIX_LABELS[upper];
  if (rulePrefix) {
    return {
      category: rulePrefix === 'SESSION' ? 'possible_credential' : 'identifier',
      labelPrefix: rulePrefix,
    };
  }
  return undefined;
}

/**
 * Choose a meaningful category and placeholder prefix (e.g. ACCOUNT, USER, TRACE,
 * CHARGE, HOST, IP, TOKEN, MRN) for an ML-flagged value using value shape, key,
 * and raw surrounding left/right context.
 */
export function inferMlLabel(
  value: string,
  key: string,
  keyFlags: number,
  leftCtx = '',
  rightCtx = '',
): MlLabel {
  // 1. Self-describing prefixed IDs (cust_..., ch_..., ord_..., pi_..., tok_...)
  const fromValue = labelFromValuePrefix(value);
  if (fromValue) return fromValue;

  // 2. Context-aware cues (URL hostnames, syslog hostnames, IPv4, auth prepositions)
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    return { category: 'ip_address', labelPrefix: 'IP' };
  }
  if (leftCtx.endsWith('://') || (/:\d{2,5}\b/.test(rightCtx) && !/^\d+$/.test(value))) {
    return { category: 'hostname', labelPrefix: 'HOST' };
  }
  if (/\d\d:\d\d:\d\d\s+$/.test(leftCtx) && /^\s+[A-Za-z0-9_.-]+(?:\[|:)/.test(rightCtx)) {
    return { category: 'hostname', labelPrefix: 'HOST' };
  }
  if (/\b(?:for|by|as)\s+['"]?$/i.test(leftCtx) && /^[A-Za-z][A-Za-z0-9_.-]{1,31}$/.test(value)) {
    return { category: 'identifier', labelPrefix: 'USER' };
  }

  // 3. Context key words (only runs on flagged findings, so negligible cost)
  if (key.length > 0) {
    const exactId = getIdentifierKeyPrefix(key);
    if (exactId) return { category: 'identifier', labelPrefix: exactId };

    const words = keyWords(key);
    const joined = words.join('');

    if ((keyFlags & KEY_PERSONAL) !== 0) {
      const hit = PERSONAL_WORD_LABELS[joined] ?? lookupWord(PERSONAL_WORD_LABELS, words);
      if (hit) return hit;
    }

    if ((keyFlags & KEY_SECRET) !== 0) {
      const hit = lookupWord(SECRET_WORD_LABELS, words);
      if (hit) return { category: 'possible_credential', labelPrefix: hit };
      // Compound suffixes like _wpnonce, authtoken
      for (const w of words) {
        if (w.endsWith('nonce')) return { category: 'possible_credential', labelPrefix: 'NONCE' };
        if (w.endsWith('token')) return { category: 'possible_credential', labelPrefix: 'TOKEN' };
        if (w.endsWith('secret')) return { category: 'possible_credential', labelPrefix: 'SECRET' };
        if (w.endsWith('passwd') || w.endsWith('password')) {
          return { category: 'possible_credential', labelPrefix: 'PASSWORD' };
        }
      }
      return { category: 'possible_credential', labelPrefix: 'SECRET' };
    }

    if ((keyFlags & KEY_NAME) !== 0) {
      // Check specific role words before generic 'name' / 'id'
      for (let i = words.length - 1; i >= 0; i--) {
        const w = words[i]!;
        if (w === 'name' || w === 'id') continue;
        const hit = NAME_WORD_LABELS[w] ?? NAME_WORD_LABELS[singular(w)];
        if (hit) return hit;
      }
      const last = words.at(-1);
      if (last && NAME_WORD_LABELS[last]) return NAME_WORD_LABELS[last]!;
      return { category: 'identifier', labelPrefix: 'NAME' };
    }

    if ((keyFlags & KEY_ID) !== 0) {
      const hit = lookupWord(ID_WORD_LABELS, words);
      return { category: 'identifier', labelPrefix: hit ?? 'ID' };
    }

    // Neutral/unfamiliar explicit keys that still carry a clear domain noun.
    // Do not fall back to bare 'name' for compound object keys like productName or themeName.
    const domainId = lookupWord(ID_WORD_LABELS, words);
    if (domainId) return { category: 'identifier', labelPrefix: domainId };
    const filteredWords = words.length > 1 ? words.filter((w) => w !== 'name') : words;
    const domainName = lookupWord(NAME_WORD_LABELS, filteredWords);
    if (domainName) return domainName;
  }

  // 3. Value-shape fallback when there is no helpful key
  if (/^[0-9]+$/.test(value) || /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value)) {
    return { category: 'identifier', labelPrefix: 'ID' };
  }
  if (/^[0-9a-f]{12,}$/i.test(value) || value.length >= 14) {
    return { category: 'possible_credential', labelPrefix: 'TOKEN' };
  }
  return { category: 'possible_credential', labelPrefix: 'VALUE' };
}
