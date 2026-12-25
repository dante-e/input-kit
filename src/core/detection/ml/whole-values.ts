import type { RawFinding } from '../../types.ts';
import { makeRawFindingFromJsonLeaf } from '../json.ts';
import type { SearchRegion } from '../shared.ts';
import { getKeyFlags, isEverydayWord, KEY_NAME, KEY_PERSONAL } from './features.ts';
import { inferMlLabel, type MlLabel } from './label.ts';

/** Fields that hold a name, address or postal code, which can have more than one word. */
const MULTI_WORD_LABELS = new Set(['USER', 'NAME', 'CUSTOMER', 'MEMBER', 'PATIENT', 'POSTAL', 'CITY', 'ADDRESS']);
const MAX_VALUE_LENGTH = 64;
const NAME_TEXT_RE = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’·・()#&-]*$/u;
/** The field name in `user="`, `'LASTNAME' => '` and `\"name\": \"` */
const KEY_BEFORE_QUOTE_RE = /([\w.-]{1,64})\\*["']?\]?\s*(?:=>|[:=])\s*\\*$/;
const BYTES_BEFORE_RE = /(?<![0-9A-Za-z:])(?:[0-9A-Za-z]{2}:){2,}$/;
/** Second half of a Canadian or UK postal code */
const POSTAL_END_RE = /^ ?\d[A-Z](?:\d|[A-Z])(?![0-9A-Za-z])/i;

interface Span {
  start: number;
  end: number;
  label?: MlLabel;
  /** The plain text of an encoded value */
  decoded?: string;
}

function isNameText(value: string): boolean {
  return value.length <= MAX_VALUE_LENGTH && value.split(' ').length <= 6 && NAME_TEXT_RE.test(value);
}

function labelForKey(key: string | undefined): MlLabel | undefined {
  if (!key) return undefined;
  const flags = getKeyFlags(key);
  if ((flags & (KEY_NAME | KEY_PERSONAL)) === 0 && !/^(?:name|address)$/i.test(key)) return undefined;
  const label = inferMlLabel('x', key, flags);
  return MULTI_WORD_LABELS.has(label.labelPrefix) ? label : undefined;
}

// Without quotes, only extend a match over name-like words up to a clear
// boundary. In particular, leave "signed in" and the next key=value intact.
const FIELD_LEFT = /(?:^|\s)([\w.-]{1,64})[ \t]*[:=][ \t]*([^:="'\r\n,;|]*)$/;
const FIELD_END = /[,;|\r\n\t]| +[\w.-]{1,64} *[:=]/;
const NAME_PART = /^[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}’'·・.-]*$/u;

function unquotedValueAround(text: string, start: number, end: number): Span | undefined {
  if (text[start - 1] !== ' ' && text[end] !== ' ' && text[end] !== '.') return undefined;
  const field = FIELD_LEFT.exec(text.slice(Math.max(0, start - MAX_VALUE_LENGTH - 80), start));
  if (!field) return undefined;
  const from = start - field[2]!.length;
  const tail = text.slice(from, from + MAX_VALUE_LENGTH + 80);
  const value = tail.slice(0, FIELD_END.exec(tail)?.index).trimEnd();
  if (!value.includes(' ') || value.length > MAX_VALUE_LENGTH || from + value.length < end) return undefined;
  const key = field[1]!;
  if (!(getKeyFlags(key) & KEY_NAME) && !/^(name|address)$/i.test(key)) return undefined;
  const label = labelForKey(key);
  if (!label || label.labelPrefix === 'POSTAL') return undefined;
  const words = value.split(/ +/);
  if (words.length > 6) return undefined;
  if (label.labelPrefix === 'ADDRESS' && /^\d+[a-z]?$/i.test(words[0]!)) words.shift();
  if (!words.every((word) => NAME_PART.test(word) && !isEverydayWord(word))) return undefined;
  return { start: from, end: from + value.length, label };
}

/** Labels of people. Only these can have a last name after them. */
const PERSON_LABELS = new Set(['USER', 'NAME', 'CUSTOMER', 'MEMBER', 'PATIENT']);
const CAPITALIZED_RE = /^\p{Lu}[\p{L}\p{M}'’-]*$/u;
const ALL_CAPS_RE = /^\p{Lu}{2,}$/u;
/** The next word of a name: Tremblay, D'Amours-Côté, O'Sullivan- Gagnon. Not Can't, Safari/18 or Retry=1. */
const NEXT_NAME_RE =
  /^-? ((?:[dl]['’])?\p{Lu}[\p{L}\p{M}]*(?:['’]\p{Lu}[\p{L}\p{M}]*|-\p{L}[\p{L}\p{M}]*)*)(?!['’]?[\p{L}\p{M}\d_]|[=/\\(@{[]|-\S|\.\w|:\/)/u;

/** Where a name in running text ends: `for user Jean-François D'Amours-Côté logged in` */
function endOfName(text: string, start: number, end: number): number {
  const first = text.slice(start, end);
  if (!CAPITALIZED_RE.test(first)) return end;
  for (let words = 0; words < 3; words++) {
    const match = NEXT_NAME_RE.exec(text.slice(end, end + MAX_VALUE_LENGTH));
    const next = match?.[1];
    if (!next || (ALL_CAPS_RE.test(next) && !ALL_CAPS_RE.test(first))) break;
    // Content-Type and OrderService are made of everyday words.
    if (next.split(/[-'’]|(?<=\p{Ll})(?=\p{Lu})/u).some(isEverydayWord)) break;
    end += match[0].length;
  }
  return end;
}

const QUERY_LEFT_RE = /(?:^|[?&\s"'])([\w.-]{1,64})=([^&=\s"'<>#]*)$/;
const QUERY_VALUE_RE = /^[^&=\s"'<>#]*/;

/** A whole value in a URL query, where spaces and accents are encoded: contact=Nadia%20Al-Mansoor */
function queryValueAround(text: string, start: number, end: number): Span | undefined {
  // Each accented letter can take six characters.
  const reach = MAX_VALUE_LENGTH * 3;
  const field = QUERY_LEFT_RE.exec(text.slice(Math.max(0, start - reach - 66), start));
  if (!field) return undefined;
  const from = start - field[2]!.length;
  const value = QUERY_VALUE_RE.exec(text.slice(from, from + reach))![0];
  if (from + value.length < end || !/%[0-9a-f]{2}|\+/i.test(value)) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return undefined;
  }
  if (!isNameText(decoded)) return undefined;
  return { start: from, end: from + value.length, label: labelForKey(field[1]), decoded };
}

/** The closing quote. The apostrophe in 'Jean D'Amours' is not one. */
function findClosingQuote(text: string, from: number, quote: string): number {
  for (let i = from; i < text.length && i < from + MAX_VALUE_LENGTH; i++) {
    if (text[i] !== quote) continue;
    if (quote === "'" && /^\p{L}'\p{L}/u.test(text.slice(i - 1, i + 2))) continue;
    return i;
  }
  return -1;
}

/** The whole quoted value around a word, when its field holds a name or an address. */
function namedValueAround(region: SearchRegion, start: number, end: number): Span | undefined {
  const { text, leaf } = region;
  if (leaf) {
    const label = leaf.type === 'string' ? labelForKey(leaf.keyName) : undefined;
    if (label) return isNameText(text) ? { start: 0, end: text.length, label } : undefined;
    // A log line stored in JSON can have fields of its own.
    if (leaf.type !== 'string') return undefined;
  }
  for (let open = start - 1; open >= 0 && open >= start - MAX_VALUE_LENGTH; open--) {
    const quote = text[open]!;
    if (quote === '\n') return undefined;
    if (quote !== '"' && quote !== "'") continue;
    const key = KEY_BEFORE_QUOTE_RE.exec(text.slice(Math.max(0, open - 80), open))?.[1];
    if (!key) continue;
    const label = labelForKey(key);
    let close = findClosingQuote(text, end, quote);
    if (!label || close === -1) return undefined;
    while (close > end && text[close - 1] === '\\') close--;
    return isNameText(text.slice(open + 1, close)) ? { start: open + 1, end: close, label } : undefined;
  }
  return undefined;
}

/**
 * The model looks at one word at a time. Widen its finds, so that a last name, the second half
 * of a postal code or the first bytes of a serial number do not stay visible beside the label.
 */
export function widenToWholeValues(findings: RawFinding[], regions: SearchRegion[]): RawFinding[] {
  if (findings.length === 0) return findings;
  const regionKey = (sourceId: string, target: string, rawStart?: number) =>
    `${sourceId}|${target}|${rawStart ?? -1}`;
  const byKey = new Map(regions.map((r) => [regionKey(r.sourceId, r.target, r.leaf?.rawStart), r]));

  const result: RawFinding[] = [];
  let lastRegion: SearchRegion | undefined;
  let lastEnd = -1;
  for (const finding of findings) {
    const region = byKey.get(regionKey(finding.sourceId, finding.target, finding.jsonInfo?.rawStart));
    if (!region) {
      result.push(finding);
      continue;
    }
    const { text, leaf } = region;
    const from = finding.jsonInfo?.innerStart ?? finding.start;
    const to = finding.jsonInfo?.innerEnd ?? finding.end;
    // Already part of the value before it.
    if (region === lastRegion && to <= lastEnd) continue;

    let span: Span = queryValueAround(text, from, to)
      ?? namedValueAround(region, from, to)
      ?? (!leaf || leaf.type === 'string' ? unquotedValueAround(text, from, to) : undefined)
      ?? { start: from, end: to };
    const previous = result[result.length - 1];
    const isLastName =
      !span.label && region === lastRegion && from === lastEnd + 1 && text[lastEnd] === ' ' &&
      previous !== undefined && MULTI_WORD_LABELS.has(previous.labelPrefix) &&
      finding.labelPrefix === 'VALUE' && /^\p{Lu}\p{L}+$/u.test(finding.matchValue);
    let mergedNeedsReview = finding.needsReview;
    if (isLastName) {
      const start = previous.jsonInfo?.innerStart ?? previous.start;
      span = { start, end: to, label: previous };
      mergedNeedsReview = Boolean(previous.needsReview && finding.needsReview);
      result.pop();
    } else if (!span.label && PERSON_LABELS.has(finding.labelPrefix)) {
      span.end = endOfName(text, from, to);
    } else if (!span.label && finding.labelPrefix === 'POSTAL') {
      span.end += POSTAL_END_RE.exec(text.slice(to, to + 8))?.[0].length ?? 0;
    } else if (!span.label) {
      const bytes = BYTES_BEFORE_RE.exec(text.slice(Math.max(0, from - MAX_VALUE_LENGTH), from))?.[0];
      // 15:21: is the start of a time.
      if (bytes && !/^\d\d:\d\d:$/.test(bytes)) {
        span.start -= bytes.length;
        span.end += /^(?::[0-9A-Za-z]{2,})+/.exec(text.slice(to, to + MAX_VALUE_LENGTH))?.[0].length ?? 0;
      }
    }

    lastRegion = region;
    lastEnd = span.end;
    if (span.start === from && span.end === to) {
      result.push(finding);
      continue;
    }
    const value = text.slice(span.start, span.end);
    const match = {
      ...finding,
      start: span.start,
      end: span.end,
      category: span.label?.category ?? finding.category,
      labelPrefix: span.label?.labelPrefix ?? finding.labelPrefix,
      matchValue: value,
      lookupKey: span.decoded ?? value,
      needsReview: mergedNeedsReview,
      jsonInfo: undefined,
    };
    result.push(
      leaf
        ? makeRawFindingFromJsonLeaf(finding.id, finding.sourceId, finding.target, leaf, match)
        : match,
    );
  }
  return result;
}
