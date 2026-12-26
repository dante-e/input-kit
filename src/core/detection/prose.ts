/** Names and addresses in running text and letters, where no field name says what they are. */

import { isPersonName } from './names.ts';
import type { TextSpanMatch } from './shared.ts';

const WORD = "\\p{Lu}[\\p{L}\\p{M}'’-]{1,30}";
const POSTAL = '(?:\\d{5}(?:-\\d{4})?|\\d{4}[ ]?[A-Z]{2}|[A-Z]\\d[A-Z][ ]?\\d[A-Z]\\d|[A-Z]{1,2}\\d[A-Z\\d]?[ ]?\\d[A-Z]{2})';
/** Four digits after a city are more often a year. */
const POSTAL_FIRST = `(?:${POSTAL}|\\d{4})`;
const CITY = `${WORD}(?:[ -]${WORD}){0,3}`;
const HOUSE = '\\d{1,5}(?:[ ]?[a-zA-Z](?![\\p{L}]))?(?:[-/]\\d{1,4})?';

/** `10 Downing Street, London SW1A 2AA` and `Flat 3, 42 Kings Road, Leeds, LS1 4AB` */
const NUMBER_FIRST = `${HOUSE},?[ ](?:${WORD}[ ]){1,4}(?:Street|Road|Avenue|Lane|Close|Court|Place|Square|Terrace|Gardens|Grove|Crescent|Drive|Way|Row|Hill|Rise|Mews|Walk|View|Hollow|Croft|Bank|St|Rd|Ave|Ln|Dr)\\b\\.?`;
/** `12 rue de Rivoli, 75001 Paris` */
const FRENCH = `${HOUSE}(?:[ ](?:bis|ter))?,?[ ](?:[Rr]ue|[Aa]venue|[Bb]oulevard|[Pp]lace|[Cc]hemin|[Aa]llée|[Qq]uai|[Ii]mpasse)[ ](?:(?:de|du|des|la|le|les|l'|d'|${WORD})[ ]?){1,6}`;
/** `Hauptstraße 12, 10115 Berlin`, `Calle de Alcalá 45, 28014 Madrid`, `Via Roma 10, 00184 Roma` */
const NUMBER_LAST = `(?:${WORD}(?:straße|strasse|str\\.|weg|gasse|platz|allee|straat|laan|gracht|plein|gatan|vägen|gade|vej|gata|veien|katu|tie|utca|ulica)|(?:Calle|Avenida|Paseo|Plaza|Carrer|Via|Viale|Piazza|Corso|Rua|Rue|Avenue)[ ](?:(?:de|del|della|la|las|los|el|da|do|dos|di|${WORD})[ ]){1,5}),?[ ]?(?:n[º°.]?[ ]?)?${HOUSE}`;
const REST = `,[ ](?:${CITY},[ ])?(?:${POSTAL_FIRST}[ ]${CITY}|${CITY},?[ ]${POSTAL}(?![\\p{L}\\d]))`;
const ADDRESS_RE = new RegExp(`(?<![\\p{L}\\p{N}._/-])(?:${NUMBER_FIRST}|${FRENCH}|${NUMBER_LAST})${REST}`, 'gu');

/** `Lena Fischer <lena@example.com>` outside a mail header */
const NAME_BEFORE_EMAIL_RE = new RegExp(`(?<![\\p{L}\\p{N}_])((?![AP]M[ ])${WORD}(?:[ ]${WORD}){1,2})[ ]<[^<>\\s@]{1,64}@[^<>\\s]{3,120}>`, 'gu');
const ROLE_RE = /\b(?:support|team|admin|info|sales|billing|security|notifications?|alerts?|system|service|desk|actions|bot|mailer|daemon|newsletter)\b/i;

const BLOCK_START_RE =
  /^[ \t]*(?:(?:ship(?:ping)?|bill(?:ing)?|deliver(?:y)?|mail(?:ing)?)(?:[ \t]+(?:address|to))?|recipient|return address|lieferadresse|rechnungsadresse|adresse de livraison|dirección de envío)[ \t]*:?[ \t]*\r?$/gim;
const NAME_LINE_RE = new RegExp(`^${WORD}(?:[ ](?:de|del|van|von|der|la|da|bin|al|${WORD})){1,4}$`, 'u');
const CITY_LINE_RE = new RegExp(`^(?:${POSTAL_FIRST}[ ]${CITY}|${CITY},?[ ](?:[A-Z]{2}[ ]+)?${POSTAL})$`, 'u');

/** `spoke with Marta Zielinska about a refund` */
const NAME_AFTER_VERB_RE = new RegExp(`\\b(?:spoke (?:with|to)|talked to|met with|call(?:ed)? from|on behalf of|(?:requested|signed|approved|submitted|reported) by|contacted|(?:patient|customer|caller|tenant|claimant|Mr|Mrs|Ms|Dr)\\.?)[ ](${WORD}[ ]${WORD})(?![\\p{L}\\p{N}_-]|[ ]${WORD}[ ]${WORD})`, 'gu');
const NOT_PERSON_WORD_RE = /^(?:The|This|That|Our|Your|Team|Group|Bank|Inc|Ltd|Corp|LLC|GmbH|University|Hospital|Department|Portal|Service|Support|Success|Care|Data|Name|Number|Account|Order|Record|Street|Road)$/;

const STREET = `\\d{1,5}(?:[ ]?[A-Za-z](?![\\p{L}]))?[ ](?:${WORD}[ ]){1,3}(?:Street|Road|Avenue|Lane|Close|Court|Place|Square|Terrace|Gardens|Grove|Crescent|Drive|Boulevard|Rise|Mews|Walk|Hollow|Croft|St|Rd|Ave|Ln|Dr|Blvd)(?![\\p{L}\\d])\\.?(?:[ ](?:[NS][EW]?|[EW]|North|South|East|West)(?![\\p{L}\\d]))?`;
const UNIT = '(?:Apt|Apartment|Suite|Ste|Unit|Flat|Floor|Fl)\\.?[ ]?#?[A-Za-z0-9-]{1,6}(?![\\p{L}\\d])|#[ ]?\\d{1,5}[A-Z]?(?![\\p{L}\\d])';
/** A street without a city: `221B Baker St, Apt 2`, or after a word such as `at` or `rent` */
const STREET_ONLY_RE = new RegExp(
  `(?<![\\p{L}\\p{N}._/-])(?:${STREET},?[ ](?:${UNIT}|${WORD}(?<!['’-])(?=[.,;"'\r\n)]|$))|(?<=["'])${STREET}(?=\\\\*["'])|(?<=(?:^|[^\\p{L}])(?:[Aa]t|[Tt]o|[Nn]ear|[Ff]rom|[Rr]ent|[Aa]ddress|[Vv]isit|[Dd]eliver)[ :]{1,3})${STREET}(?:,[ ]${WORD}(?<!['’-])(?=[.,;"'\\r\\n)]|$))?)`, 'gu');

const DN_NEXT = '(?=\\s{0,2}[,/+]\\s{0,2}(?:cn|ou|o|dc|c|l|st|uid|email(?:Address)?)=)';
const DN_BEFORE = '(?<=(?:ou|o|dc|c|l|st)=[^,/=\\r\\n]{1,64}[,/]\\s{0,2})';
const DN_VALUE = '(?:\\\\{1,2}[,+]|[^,/+="\'<>;\\r\\n\\\\]){1,80}?';
/** People in LDAP and certificate names: `cn=Priya Patel,ou=Finance,dc=example` */
const DN_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(cn|uid|sn|surname|givenName|gn)=(${DN_VALUE})${DN_NEXT}|${DN_BEFORE}(cn|uid|sn|surname|givenName|gn)=(${DN_VALUE})(?=$|["'<>;,/\\r\\n\\s\\\\])`, 'giu');
const DN_GROUP_RE =
  /\b(?:admins?|administrators?|users?|groups?|computers?|services?|servers?|accounts?|domain|config|schema|builtin|managers?|readers?|replicator|root|ca|authority|certificate|proxy|system)\b|\d$|[.*:]/i;

/** Whether a position is inside the name of a group or a branch: `cn=Domain Admins,ou=Groups` */
export function isDirectoryGroup(text: string, position: number): boolean {
  const before = /(?<![\p{L}\p{N}_-])(cn|ou|dc)=([^,="'<>\r\n]{0,60})$/iu.exec(text.slice(Math.max(0, position - 64), position));
  if (!before) return false;
  if (!/^cn$/i.test(before[1]!)) return true;
  const rest = /^[^,="'<>\r\n]{0,60}/.exec(text.slice(position, position + 60))![0];
  return DN_GROUP_RE.test(before[2]! + rest) && /^,\s?(?:cn|ou|dc)=/i.test(text.slice(position + rest.length, position + rest.length + 6));
}

/** A login name is one word, so it only counts as a person in a branch for people. */
function isPersonInDn(key: string, value: string, around: string): boolean {
  if (DN_GROUP_RE.test(value)) return false;
  if (!/^cn$/i.test(key)) return true;
  if (/[ ,]/.test(value)) return value.split(/[ ,\\]+/).every((w) => /^\p{Lu}/u.test(w) || /^(?:de|del|van|von|der|la|da|bin|al)$/.test(w));
  return /ou=(?:people|users|staff|employees|persons?)\b/i.test(around);
}

function push(out: TextSpanMatch[], start: number, value: string, labelPrefix: string, reason: string): void {
  out.push({
    start, end: start + value.length, category: 'identifier', severity: 'suggest', reason,
    matchValue: value, lookupKey: value, labelPrefix, userDefined: false,
  });
}

/** The lines under `Ship to:`. Reads at most six, and only when one is a city with a postal code. */
function scanAddressBlocks(text: string, out: TextSpanMatch[]): void {
  for (const m of text.matchAll(BLOCK_START_RE)) {
    const lines: Array<{ start: number; value: string }> = [];
    let pos = m.index + m[0].length + 1;
    for (let i = 0; i < 6 && pos < text.length; i++) {
      const newline = text.indexOf('\n', pos);
      const end = newline === -1 ? text.length : newline;
      if (end - pos > 90) break;
      const line = text.slice(pos, end);
      const value = line.trim();
      if (!value || /[:={}<>]/.test(value)) break;
      lines.push({ start: pos + line.indexOf(value), value });
      pos = end + 1;
    }
    const city = lines.findIndex((l) => CITY_LINE_RE.test(l.value));
    if (city < 1) continue;
    let first = 0;
    if (NAME_LINE_RE.test(lines[0]!.value)) {
      push(out, lines[0]!.start, lines[0]!.value, 'NAME', 'Name above an address detected');
      first = 1;
    }
    const last = lines[city]!;
    const start = lines[Math.min(first, city)]!.start;
    push(out, start, text.slice(start, last.start + last.value.length), 'ADDRESS', 'Address block detected');
  }
}

export function scanProse(text: string, out: TextSpanMatch[]): void {
  if (text.includes(',') && /\d{4}|\d[A-Z]{2}/.test(text)) {
    for (const m of text.matchAll(ADDRESS_RE)) push(out, m.index, m[0], 'ADDRESS', 'Street address detected');
  }
  if (text.includes(' <') && text.includes('@')) {
    for (const m of text.matchAll(NAME_BEFORE_EMAIL_RE)) {
      if (!ROLE_RE.test(m[1]!)) push(out, m.index, m[1]!, 'NAME', 'Name before an email address detected');
    }
  }
  for (const m of text.matchAll(NAME_AFTER_VERB_RE)) {
    const name = m[1]!;
    if (!isPersonName(name) || name.split(' ').some((w) => NOT_PERSON_WORD_RE.test(w))) continue;
    push(out, m.index + m[0].length - name.length, name, 'NAME', 'Name in running text detected');
  }
  if (/\d/.test(text)) {
    for (const m of text.matchAll(STREET_ONLY_RE)) push(out, m.index, m[0], 'ADDRESS', 'Street address detected');
  }
  if (/(?:cn|uid|sn|gn|givenname|surname)=/i.test(text)) {
    for (const m of text.matchAll(DN_RE)) {
      const key = (m[1] ?? m[3])!;
      const value = (m[2] ?? m[4])!;
      const around = text.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80);
      if (isPersonInDn(key, value, around)) push(out, m.index + key.length + 1, value, 'NAME', 'Person in a directory name detected');
    }
  }
  if (text.includes('\n')) scanAddressBlocks(text, out);
}
