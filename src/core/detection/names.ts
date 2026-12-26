/** People in running text, found by the words themselves: a known first name, or words that are not in any list. */

import type { TextSpanMatch } from './shared.ts';
import { isCommonWord, isGivenName, isLastNameWord } from './word-lists.ts';

const WORD = "\\p{Lu}[\\p{L}\\p{M}]{0,30}(?:['’-]\\p{L}[\\p{L}\\p{M}]{0,30}){0,3}";
const PARTICLE = '(?:de la|de los|van der|van den|de|del|da|dos|di|du|van|von|der|bin|ibn|al|el)';
/** Words with a capital in a row. Not part of a path, a class name, an assignment or an address. */
const RUN_RE = new RegExp(
  `(?=\\p{Lu})(?<![\\p{L}\\p{N}_.@/\\\\%&#$-]|\\\\[a-z])${WORD}(?:[ ](?:${PARTICLE}[ ])?${WORD}){1,6}(?![\\p{L}\\p{N}_(\\\\/=@-]|\\.\\p{L}|:\\/|['’]\\p{L})`, 'gu');
/** After a first name, the next word is a place or a thing: `Sofia Airport`, `Oscar Awards` */
const isSurname = (word: string): boolean => word.length > 1 && (isLastNameWord(word) || !isCommonWord(word));
const isMixedCase = (word: string): boolean => /\p{Ll}/u.test(word);
/** `SoftwareUpdate`, but not `McNamara`, `DeSouza` or `D'Angelo` */
const CLASS_NAME_RE = /\p{Ll}\p{Lu}/u;
const NAME_PREFIX_RE = /^(?:Ma?c|De|Di|Da|La|Le|Van|Fitz|O['’]|D['’])(?=\p{Lu})/u;
const isUnknown = (word: string): boolean =>
  word.length > 2 && isMixedCase(word) && !CLASS_NAME_RE.test(word.replace(NAME_PREFIX_RE, '')) &&
  !word.split(/[-'’]/).some((part) => part.length > 2 && isCommonWord(part));

/** For a value with a word such as `customer` before it, which already says that it is a person */
export function isPersonName(value: string): boolean {
  const words = value.split(/\s+/).filter((w) => /^\p{Lu}/u.test(w));
  const last = words.at(-1);
  if (!last || words.some((w) => CLASS_NAME_RE.test(w.replace(NAME_PREFIX_RE, ''))) || !words.every((w) => isMixedCase(w) || w.length > 2 || /^\p{Lu}\.?$/u.test(w))) return false;
  return !isCommonWord(last) || (words.length > 1 && isLastNameWord(last) && (isGivenName(words[0]!) || !isCommonWord(words[0]!)));
}

export function scanFullNames(text: string, out: TextSpanMatch[]): void {
  const push = (start: number, end: number): void => {
    const value = text.slice(start, end);
    out.push({
      start, end, category: 'identifier', severity: 'suggest', reason: 'Name of a person detected',
      matchValue: value, lookupKey: value, labelPrefix: 'NAME', userDefined: false,
    });
  };
  for (const m of text.matchAll(RUN_RE)) {
    const words = [...m[0].matchAll(/\S+/g)].map((w) => ({ text: w[0], start: m.index + w.index }));
    for (let i = 0; i < words.length - 1; i++) {
      if (!isGivenName(words[i]!.text.split(/[-'’]/)[0]!)) continue;
      let last = i;
      for (let j = i + 1; j < words.length && j < i + 6; j++) {
        const word = words[j]!.text;
        if (/^\p{Ll}/u.test(word)) continue;
        if (!isGivenName(word) && !isSurname(word)) break;
        // LAST NAME in capitals is fine, but `Anna API` is not a name.
        if (isMixedCase(words[i]!.text) && !isMixedCase(word) && word.length < 5) break;
        last = j;
        if (isLastNameWord(word)) break;
      }
      if (last === i) continue;
      push(words[i]!.start, words[last]!.start + words[last]!.text.length);
      words.splice(i, last - i + 1, { text: 'x', start: 0 });
    }
    // Two or three words that no list knows, such as `Peregrine Ashdown`. A brand can look the same.
    for (let i = 0; i < words.length; i++) {
      let last = i;
      while (last < words.length && (isUnknown(words[last]!.text) || (last > i && words[last]!.text !== 'x' && /^\p{Ll}/u.test(words[last]!.text)))) last++;
      if (last - i > 1 && last - i < 5 && /^\p{Lu}/u.test(words[last - 1]!.text)) {
        push(words[i]!.start, words[last - 1]!.start + words[last - 1]!.text.length);
      }
      i = Math.max(i, last);
    }
  }
}

// Letters by range, without the `u` flag, which reads long texts several times faster than `\p{L}`
const JOINED_RE = /[\w.+\-\u00c0-\u024f\u0370-\u052f]{7,}/g;
const PARTICLE_ONLY_RE = /^(?:de|van|von|der|den|la|al|el|ten|bin)$/i;
/** Domains and classes: `karen-millen.com`, `org.apache.catalina` */
const NOT_A_FILE_RE = /\.(?:com|org|net|io|dev|co|ai|app|local|internal|py|js|ts|java)$/i;

const FILE_ENDING_RE = /^(?:pkg|plist|dmg|png|jpe?g|gif|svg|webp|pdf|csv|tsv|xlsx?|docx?|pptx?|zip|tar|tgz|json|ya?ml|toml|html?|css|log|txt|exe|dll|jar|war|mp[34]|mov|wav)$/i;

function findNameInside(token: string): [number, number] | null {
  if (NOT_A_FILE_RE.test(token) || /^[\p{Ll}\p{N}]+$|\p{L}\.\p{L}+\.\p{L}/u.test(token)) return null;
  const words = [...token.matchAll(/\p{Lu}?\p{Ll}+|\p{Lu}+(?!\p{Ll})|\p{N}+/gu)].map((w) => ({ text: w[0], start: w.index, end: w.index + w[0].length }));
  const isOther = (w: { text: string } | undefined): boolean =>
    w !== undefined && w.text.length > 2 && /^\p{L}+$/u.test(w.text) && !isCommonWord(w.text) && !FILE_ENDING_RE.test(w.text);
  const first = words.findIndex((w) => (isGivenName(w.text) && !isCommonWord(w.text)) || w.text === 'Jan');
  if (first < 0) return null;
  let next = first + 1;
  while (next < words.length && PARTICLE_ONLY_RE.test(words[next]!.text)) next++;
  if (isOther(words[next])) return [words[first]!.start, words[next]!.end];
  if (isOther(words[first - 1])) return [words[first - 1]!.start, words[first]!.end];
  return null;
}

/** Names in file names, links and logins: `export_giulia_ferraro_2026`, `Kowalski_Jan`, `MatildaHenriksen` */
export function scanJoinedNames(text: string, out: TextSpanMatch[]): void {
  // Logs repeat the same words, so each one is only read once.
  const seen = new Map<string, [number, number] | null>();
  for (const m of text.matchAll(JOINED_RE)) {
    const token = m[0];
    if (token.length > 120) continue;
    let span = seen.get(token);
    if (span === undefined) seen.set(token, (span = findNameInside(token)));
    // Not in a login of an email address, a function call or the start of a link
    if (!span || /[@%\\]|:\/\/$/.test(text.slice(Math.max(0, m.index - 3), m.index)) || /[(@]/.test(text[m.index + token.length] ?? '')) continue;
    const value = token.slice(span[0], span[1]);
    const start = m.index + span[0];
    out.push({
      start, end: start + value.length, category: 'identifier', severity: 'suggest', reason: 'Name in a file name or a link detected',
      matchValue: value, lookupKey: value, labelPrefix: 'NAME', userDefined: false,
    });
  }
}
