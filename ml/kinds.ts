import type { Span } from './snippets.ts';

export const KINDS = ['password or key', 'username', 'person name', 'email', 'phone', 'address', 'IP or host', 'other ID'] as const;
export type Kind = (typeof KINDS)[number];

const SECRET_WORD_RE = /pass(?:w|p|code|_|\b)|pwd|secret|token|api.?key|access.?key|private.?key|credential|auth(?:orization)?\b|bearer|basic|cookie|session|jsessionid|signature|\bsig\b|\bcvv|\bcvc|\bpin\b|\botp\b|nonce|rcon|storepass|sudo -S/i;
/** Outside a `key=value`, the word must be right before the value: `password for jdoe` names a user. */
const SECRET_BEFORE_RE = new RegExp(`(?:${SECRET_WORD_RE.source}|-{1,2}pw|-p)["' ]*$`, 'i');
const USER_WORD_RE = /user|login|account|principal|uid|owner|actor|\bby\b|\bfor\b|sender|nick|logged|identity|ruser|member/i;
const NAME_WORD_RE = /name|customer|patient|contact|recipient|holder|person|employee|assignee|kund|nom\b/i;
const ADDRESS_WORD_RE = /addr|street|stras|city|town|ort0|postal|postcode|zip|pstlz|county|birthplace|location/i;

/** A rough kind for each marked value, from its look and the words before it. It only groups results in reports. */
export function kindOf(text: string, { start, end }: Span): Kind {
  const value = text.slice(start, end);
  const before = text.slice(Math.max(0, text.lastIndexOf('\n', start - 1) + 1, start - 60), start);
  const key = /([\w.\- ]{1,40})["'\\\])]*\s*(?:=>|[:=])\s*[\\"'([<]*$/.exec(before)?.[1];
  const field = key ?? before.slice(-24);
  const isSecret = key ? SECRET_WORD_RE.test(key) : SECRET_BEFORE_RE.test(before);
  if (/^[^\s@]+@[^\s@]+$/.test(value) && !isSecret) return 'email';
  if (/^(?:\d{1,3}\.){3}\d{1,3}$|^[\da-f]*:[\da-f:.]+$|^[\w-]+(?:\.[\w-]+)+$/i.test(value) && /\d+\.\d+\.\d+\.\d+|::|\.(?:com|net|org|local|internal|example|io)$/i.test(value)) return 'IP or host';
  if (isSecret || /^(?:eyJ|sk[-_]|gh[pousr]_|AKIA|xox)/.test(value)) return 'password or key';
  if (ADDRESS_WORD_RE.test(field)) return 'address';
  if (/^\+?[\d ()./-]{8,20}$/.test(value) && (/^\+|phone|tel|mobile|fax|call/i.test(value + field))) return 'phone';
  const words = value.split(/\s+/);
  if (/^\p{Lu}[\p{L}'’.-]+$/u.test(words[0]!) && (words.length > 1 && !/\d/.test(value) || NAME_WORD_RE.test(field))) return 'person name';
  if (/\d/.test(value) && /\s/.test(value) && /\p{L}{3}/u.test(value)) return 'address';
  if (USER_WORD_RE.test(field) || /^\p{L}[\p{L}._-]*\d{0,4}$/u.test(value)) return 'username';
  if (value.length >= 20 && /\d/.test(value) && /[a-z]/i.test(value) && !/^[\da-f]{8}-/i.test(value)) return 'password or key';
  return /\d/.test(value) ? 'other ID' : /^\p{Lu}/u.test(value) ? 'person name' : 'username';
}
