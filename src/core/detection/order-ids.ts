/** Order and cart IDs stay readable in every format: they are needed for troubleshooting and name nobody. */

import type { RawFinding } from '../types.ts';
import { regionKeyOf, findingRegionKey, spanOf } from './context.ts';
import { keyWords } from './ml/features.ts';
import type { SearchRegion } from './shared.ts';

const NOUN = String.raw`(?:(?<![A-Za-z])(?:[Oo]rder|[Cc]art|[Bb]asket|[Qq]uote)|(?<=[a-z])(?:Order|Cart|Basket|Quote)|(?<![A-Za-z])(?:ORDER|CART|BASKET|QUOTE))[sS]?`;
const ID = String.raw`(?:[Ii][Dd]|ID|[Cc]ode|CODE|[Nn]o|NO|[Nn]um(?:ber)?|NUM(?:BER)?|[Rr]ef(?:erence)?|REF|[Gg]uid|GUID|[Uu]uid|UUID)`;
/** `order 1`, `order #1`, `orderId=1`, `"order_id": "1"`, `/orders/1` */
const LABEL = String.raw`${NOUN}(?:[ _.-]?${ID}\.?)?\\*["'\]]?[ \t]*(?:=>|[:=/])?[ \t]*\\*["'\[(#]{0,3}`;
/** `"cart":{"code":"1"` */
const NESTED = String.raw`${NOUN}\\*["']\s*:\s*\{[^{}]{0,80}\\*["']${ID}\\*["']\s*:\s*\\*["']?`;
const BEFORE_RE = new RegExp(`(?:${LABEL}|${NESTED})$`);
const LABELED_RE = new RegExp(String.raw`(?:${LABEL}|${NESTED})(?<![A-Za-z])([A-Za-z0-9][\w-]{3,63})(?![\w-])`, 'g');

const VALUE_RE = /^(?=.*\d)[A-Za-z0-9][\w-]{0,63}$/;
/** The value says what it is: ORD-8841, ord_9fKx27LmQ */
const PREFIXED_RE = /^(?:ord|order|cart)[-_](?=.*\d)[\w-]+$/i;
const NOUNS = new Set(['order', 'orders', 'cart', 'carts', 'basket', 'baskets', 'quote', 'quotes']);
const ID_WORDS = new Set(['id', 'code', 'no', 'num', 'number', 'ref', 'reference', 'guid', 'uuid']);
const JOINED_KEY_RE = /^(?:order|cart|basket|quote)(?:id|code|no|num|number|ref|guid|uuid)$/;
const REACH = 120;

function isOrderKey(key: string): boolean {
  const words = keyWords(key);
  const last = words.at(-1);
  if (!last) return false;
  return NOUNS.has(last) || JOINED_KEY_RE.test(last) || (ID_WORDS.has(last) && NOUNS.has(words.at(-2) ?? ''));
}

/** Whether the value at this place is an order or cart ID. `key` is the name of its field, when that is known. */
export function isOrderId(region: SearchRegion, start: number, end: number, key = ''): boolean {
  const { text, leaf } = region;
  if (end - start > 64) return false;
  const value = text.slice(start, end);
  if (!VALUE_RE.test(value)) return false;
  if (PREFIXED_RE.test(value)) return true;
  if (key && isOrderKey(key)) return true;
  if (leaf && end - start === text.length) {
    const { keyName = '', parentKey = '' } = leaf;
    if (isOrderKey(keyName) || (ID_WORDS.has(keyName.toLowerCase()) && isOrderKey(parentKey))) return true;
  }
  return BEFORE_RE.test(text.slice(Math.max(0, start - REACH), start));
}

/** Finds based on the look of a value. A card number or a national ID beside the word `order` is still one. */
const GENERIC_REASON_RE = /^(?:UUID identifier|Structured identifier|Identifier JSON key|Looks sensitive)/;
/** Labels for a value that nothing beside it explains */
const UNEXPLAINED_RE = /^(?:VALUE|ID|UUID|ORDER|CART)$/;

/**
 * Leaves out order and cart IDs, and later copies of them that have no label of their own.
 * Credentials, card numbers and the user's own rules still apply to the same text.
 */
export function withoutOrderIds(findings: RawFinding[], regions: SearchRegion[]): RawFinding[] {
  const candidates = findings.filter((f) => !f.userDefined && GENERIC_REASON_RE.test(f.reason));
  if (candidates.length === 0) return findings;
  const byKey = new Map(regions.map((r) => [regionKeyOf(r), r]));
  const ids = new Set<string>();
  for (const region of regions) {
    const { text, leaf } = region;
    if (leaf && isOrderId(region, 0, text.length)) ids.add(text);
    if (!/order|cart|basket|quote/i.test(text)) continue;
    for (const m of text.matchAll(LABELED_RE)) if (/\d/.test(m[1]!)) ids.add(m[1]!);
  }
  const drop = new Set(
    candidates.filter((f) => {
      if (UNEXPLAINED_RE.test(f.labelPrefix) && ids.has(f.matchValue)) return true;
      const region = byKey.get(findingRegionKey(f));
      const { start, end } = spanOf(f);
      return region !== undefined && isOrderId(region, start, end);
    }),
  );
  return drop.size === 0 ? findings : findings.filter((f) => !drop.has(f));
}
