import type { RawFinding } from '../../types.ts';
import { makeRawFindingFromJsonLeaf } from '../json.ts';
import type { SearchRegion } from '../shared.ts';
import { getKeyFlags, isEverydayWord, KEY_NAME, KEY_PERSONAL } from './features.ts';
import { inferMlLabel, type MlLabel } from './label.ts';

/** Fields that hold a name, address, DOB, IBAN, phone, or postal code, which can have more than one word. */
const MULTI_WORD_LABELS = new Set(['USER', 'NAME', 'CUSTOMER', 'MEMBER', 'PATIENT', 'POSTAL', 'CITY', 'ADDRESS', 'DOB', 'PHONE', 'IBAN']);
const MAX_VALUE_LENGTH = 64;
const MAX_ADDRESS_LENGTH = 160;
const NAME_TEXT_RE = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’·・()/#^&-]*$/u;
const ADDRESS_TEXT_RE = /^[\p{L}\p{M}\d〒№][\p{L}\p{M}\d .,'’·・()/#&:〒№ºª-]*$/u;
/** The field name in `user="`, `'LASTNAME' => '` and `\"name\": \"` */
const KEY_BEFORE_QUOTE_RE = /([\w.-]{1,64})\\*["']?\]?\s*(?:=>|[:=])\s*\\*$/;
const BYTES_BEFORE_RE = /(?<![0-9A-Za-z:])(?:[0-9A-Za-z]{2}:){2,}$/;
/** Second half of a Canadian or UK postal code */
const POSTAL_END_RE = /^ ?\d[A-Z](?:\d|[A-Z])(?![0-9A-Za-z])/i;
/** Second half of a Swedish, Czech, Slovak or Greek postal code: `903 26` */
const POSTAL_DIGITS_END_RE = /^ \d{2}(?![\p{L}\d.:%/-])/u;

interface Span {
  start: number;
  end: number;
  label?: MlLabel;
  /** The plain text of an encoded value */
  decoded?: string;
}

const ESCAPED_LETTER_RE = /\\+u[0-9a-f]{4}|(?:\\+x[0-9a-f]{2})+|&#x?[0-9a-f]{2,5};/gi;

function isNameText(raw: string, isAddress = false): boolean {
  const value = raw.replace(ESCAPED_LETTER_RE, 'x');
  if (isAddress && /^0x[0-9a-f]/i.test(value)) return false;
  const maxLen = isAddress ? MAX_ADDRESS_LENGTH : MAX_VALUE_LENGTH;
  const maxWords = isAddress ? 18 : 6;
  const re = isAddress ? ADDRESS_TEXT_RE : NAME_TEXT_RE;
  return value.length <= maxLen && value.split(/\s+/).length <= maxWords && re.test(value);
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
const FIELD_LEFT = /(?:^|[\s(\[])([\w.-]{1,64})[ \t]*(?:=>|[:=])[ \t]*([^:="'\r\n;|]*)$/;
const FIELD_END = /[,;|\r\n\t]| +[\w.-]{1,64} *(?:=>|[:=])/;
const ADDRESS_FIELD_END = /[;|\r\n\t)\]}]| +[\w.-]{1,64} *(?:=>|[:=])/;
const NAME_PART = /^[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}’'·・.-]*$/u;

function unquotedValueAround(text: string, start: number, end: number): Span | undefined {
  if (text[start - 1] !== ' ' && text[end] !== ' ' && text[end] !== '.' && text[end] !== ',') return undefined;
  const field = FIELD_LEFT.exec(text.slice(Math.max(0, start - MAX_ADDRESS_LENGTH - 80), start));
  if (!field) return undefined;
  const key = field[1]!;
  if (!(getKeyFlags(key) & KEY_NAME) && !/^(name|address)$/i.test(key)) return undefined;
  const label = labelForKey(key);
  if (!label || label.labelPrefix === 'POSTAL') return undefined;
  const isAddress = label.labelPrefix === 'ADDRESS';
  if (!isAddress && field[2]!.includes(',')) return undefined;
  const from = start - field[2]!.length;
  const maxLen = isAddress ? MAX_ADDRESS_LENGTH : MAX_VALUE_LENGTH;
  const tail = text.slice(from, from + maxLen + 80);
  const endRe = isAddress ? ADDRESS_FIELD_END : FIELD_END;
  const value = tail.slice(0, endRe.exec(tail)?.index).trimEnd().replace(/,$/, '');
  if (!value.includes(' ') || value.length > maxLen || from + value.length < end) return undefined;
  if (isAddress) {
    if (!isNameText(value, true)) return undefined;
    return { start: from, end: from + value.length, label };
  }
  const words = value.split(/ +/);
  if (words.length > 6) return undefined;
  if (!words.every((word) => NAME_PART.test(word) && !isEverydayWord(word))) return undefined;
  return { start: from, end: from + value.length, label };
}

/** Labels of people. Only these can have a last name after them. */
const PERSON_LABELS = new Set(['USER', 'NAME', 'CUSTOMER', 'MEMBER', 'PATIENT']);
const CAPITALIZED_RE = /^[\p{Lu}\p{Lo}][\p{L}\p{M}'’-]*$/u;
const LEADING_PARTICLE_RE = /^(?:van|von|de|del|da|di|du|bin|ibn|la|le)$/i;
const ALL_CAPS_RE = /^\p{Lu}{2,}$/u;
/** Optional lowercase nobiliary particle before a surname: `de la Cruz`, `van der Berg`, `von Neumann`, `bin Said`. */
const PARTICLE_RE = /^(?: (?:de la|de los|van der|van den|de|del|da|di|du|van|von|bin|ibn|la|le|al))+/;
/** The next word of a name: Tremblay, D'Amours-Côté, O'Sullivan- Gagnon, or non-cased Arabic/CJK/Hangul names. */
const NEXT_NAME_RE =
  /^(?:-? |, )((?:[dl]['’])?[\p{Lu}\p{Lo}][\p{L}\p{M}]*(?:['’]\p{Lu}[\p{L}\p{M}]*|-\p{L}[\p{L}\p{M}]*)*)(?!['’]?[\p{L}\p{M}\d_]|[=/\\(@{[]|-\S|\.\w|:\/)/u;
const NAME_SUFFIX_RE = /^ (?:Jr\.?|Sr\.?|II|III|IV)(?![\p{L}\p{M}\d_])/u;

/** Where a name in running text ends: `for user Jean-François D'Amours-Côté logged in` or `O'Brien, Liam` */
function endOfName(text: string, start: number, end: number): number {
  const first = text.slice(start, end);
  if (!CAPITALIZED_RE.test(first) && !LEADING_PARTICLE_RE.test(first)) return end;
  for (let words = 0; words < 4; words++) {
    const rest = text.slice(end, end + MAX_VALUE_LENGTH);
    const particle = PARTICLE_RE.exec(rest);
    const afterParticle = particle ? rest.slice(particle[0].length) : rest;
    const match = NEXT_NAME_RE.exec(afterParticle);
    const next = match?.[1];
    if (!next || (ALL_CAPS_RE.test(next) && !ALL_CAPS_RE.test(first))) break;
    // Content-Type and OrderService are made of everyday words.
    if (next.split(/[-'’]|(?<=\p{Ll})(?=\p{Lu})/u).some(isEverydayWord)) break;
    end += (particle ? particle[0].length : 0) + match[0].length;
    // After `, FirstName` in reversed `Last, First` format, stop after capturing first name.
    if (match[0].startsWith(', ')) break;
  }
  const suffix = NAME_SUFFIX_RE.exec(text.slice(end, end + 12));
  if (suffix) end += suffix[0].length;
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
function findClosingQuote(text: string, from: number, quote: string, maxLen = MAX_VALUE_LENGTH): number {
  for (let i = from; i < text.length && i < from + maxLen; i++) {
    if (text[i] !== quote) continue;
    if (quote === "'" && /^\p{L}'\p{L}/u.test(text.slice(i - 1, i + 2))) continue;
    return i;
  }
  return -1;
}

/** The whole quoted or XML-tag value around a word, when its field holds a name or an address. */
function namedValueAround(region: SearchRegion, start: number, end: number): Span | undefined {
  const { text, leaf } = region;
  if (leaf) {
    const label = leaf.type === 'string' ? labelForKey(leaf.keyName) : undefined;
    if (label) {
      return isNameText(text, label.labelPrefix === 'ADDRESS') ? { start: 0, end: text.length, label } : undefined;
    }
    // A log line stored in JSON can have fields of its own.
    if (leaf.type !== 'string') return undefined;
  }
  for (let open = start - 1; open >= 0 && open >= start - MAX_ADDRESS_LENGTH; open--) {
    const ch = text[open]!;
    if (ch === '\n') return undefined;
    // XML element body: `<ns:BillingAddress>118 Queen St W, Toronto, ON M5H 2N2</ns:BillingAddress>`
    if (ch === '>') {
      const tagMatch = /<([A-Za-z][\w:.-]{0,63})(?:[ \t][^<>\r\n]{0,120})?>$/.exec(
        text.slice(Math.max(0, open - 120), open + 1),
      );
      if (tagMatch) {
        const fullTag = tagMatch[1]!;
        const localKey = fullTag.slice(fullTag.lastIndexOf(':') + 1);
        const label = labelForKey(localKey);
        if (label) {
          const isAddress = label.labelPrefix === 'ADDRESS';
          const maxLen = isAddress ? MAX_ADDRESS_LENGTH : MAX_VALUE_LENGTH;
          const closeTag = `</${fullTag}>`;
          const closeIdx = text.indexOf(closeTag, end);
          if (closeIdx !== -1 && closeIdx - (open + 1) <= maxLen) {
            const inner = text.slice(open + 1, closeIdx);
            const trimmed = inner.trim();
            if (trimmed.length > 0 && isNameText(trimmed, isAddress)) {
              const lead = inner.length - inner.trimStart().length;
              return { start: open + 1 + lead, end: open + 1 + lead + trimmed.length, label };
            }
          }
        }
      }
      continue;
    }
    if (ch !== '"' && ch !== "'") continue;
    const key = KEY_BEFORE_QUOTE_RE.exec(text.slice(Math.max(0, open - 80), open))?.[1];
    if (!key) continue;
    const label = labelForKey(key);
    const isAddress = label?.labelPrefix === 'ADDRESS';
    const maxLen = isAddress ? MAX_ADDRESS_LENGTH : MAX_VALUE_LENGTH;
    if (start - open > maxLen) return undefined;
    let close = findClosingQuote(text, end, ch, maxLen);
    if (!label || close === -1) return undefined;
    while (close > end && text[close - 1] === '\\') close--;
    return isNameText(text.slice(open + 1, close), isAddress)
      ? { start: open + 1, end: close, label }
      : undefined;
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
    if (region === lastRegion && to <= lastEnd) {
      // A sure find inside an unsure one: hide all of it.
      const outer = result[result.length - 1]!;
      if (outer.needsReview && !finding.needsReview) result[result.length - 1] = { ...outer, needsReview: false };
      continue;
    }

    let span: Span = queryValueAround(text, from, to)
      ?? namedValueAround(region, from, to)
      ?? (!leaf || leaf.type === 'string' ? unquotedValueAround(text, from, to) : undefined)
      ?? { start: from, end: to };
    const previous = result[result.length - 1];
    const isLastName =
      !span.label && region === lastRegion && from === lastEnd + 1 && text[lastEnd] === ' ' &&
      previous !== undefined && MULTI_WORD_LABELS.has(previous.labelPrefix) &&
      finding.labelPrefix === 'VALUE' && /^[\p{Lu}\p{Lo}][\p{L}\p{M}'’-]*$/u.test(finding.matchValue);
    let mergedNeedsReview = finding.needsReview;
    if (isLastName) {
      const start = previous.jsonInfo?.innerStart ?? previous.start;
      span = { start, end: to, label: previous };
      mergedNeedsReview = Boolean(previous.needsReview && finding.needsReview);
      result.pop();
    } else if (!span.label && PERSON_LABELS.has(finding.labelPrefix)) {
      span.end = endOfName(text, from, to);
    } else if (!span.label && finding.labelPrefix === 'POSTAL') {
      const endRe = /^\d{3}$/.test(text.slice(from, to)) ? POSTAL_DIGITS_END_RE : POSTAL_END_RE;
      span.end += endRe.exec(text.slice(to, to + 8))?.[0].length ?? 0;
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
