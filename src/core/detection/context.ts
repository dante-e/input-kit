/** Finds that depend on other finds: copies of decoded values, parts of names, and values beside a card or bank code. */

import { makeDecisionKey, reviewDecision } from '../review.ts';
import type { FindingCategory, RawFinding, ReviewRules } from '../types.ts';
import { makeRawFindingFromJsonLeaf } from './json.ts';
import { isEverydayWord } from './ml/features.ts';
import { ML_REASON } from './ml/index.ts';
import { scanFullNames, scanJoinedNames } from './names.ts';
import { isDirectoryGroup } from './prose.ts';
import {
  NON_SECRET_KV_LITERALS,
  PLACEHOLDER_TOKEN_RE,
  isPlaceholderValue,
  type SearchRegion,
  type TextSpanMatch,
} from './shared.ts';

/** Position in the text of its region */
export const spanOf = (f: RawFinding) => ({
  start: f.jsonInfo ? (f.jsonInfo.innerStart ?? 0) : f.start,
  end: f.jsonInfo ? (f.jsonInfo.innerEnd ?? f.jsonInfo.decodedValue.length) : f.end,
});

const regionKey = (sourceId: string, target: string, rawStart?: number): string =>
  `${sourceId}\0${target}\0${rawStart ?? -1}`;
export const regionKeyOf = (r: SearchRegion): string => regionKey(r.sourceId, r.target, r.leaf?.rawStart);
export const findingRegionKey = (f: RawFinding): string => regionKey(f.sourceId, f.target, f.jsonInfo?.rawStart);

/** Answers whether a span is already found, in O(log n). Positions are relative to the region. */
export class SpanIndex {
  private readonly regions = new Map<string, { starts: number[]; maxEnds: number[] }>();

  constructor(findings: RawFinding[]) {
    const spans = new Map<string, Array<{ start: number; end: number }>>();
    for (const f of findings) {
      const key = findingRegionKey(f);
      const list = spans.get(key);
      if (list) list.push(spanOf(f));
      else spans.set(key, [spanOf(f)]);
    }
    for (const [key, list] of spans) {
      list.sort((a, b) => a.start - b.start);
      let max = -1;
      this.regions.set(key, {
        starts: list.map((s) => s.start),
        maxEnds: list.map((s) => (max = Math.max(max, s.end))),
      });
    }
  }

  /** The furthest end of the spans that start before `position`. */
  private reach(key: string, position: number): number {
    const region = this.regions.get(key);
    if (!region) return -1;
    let lo = 0;
    let hi = region.starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (region.starts[mid]! < position) lo = mid + 1;
      else hi = mid;
    }
    return lo === 0 ? -1 : region.maxEnds[lo - 1]!;
  }

  overlaps(key: string, start: number, end: number): boolean {
    return this.reach(key, end) > start;
  }

  contains(key: string, start: number, end: number): boolean {
    return this.reach(key, start + 1) >= end;
  }
}

/** Puts found spans in a region, without overlaps with each other or with known finds. */
function createEmitter(prefix: string, known: SpanIndex, out: RawFinding[]) {
  const seen = new Set<string>();
  return (region: SearchRegion, match: TextSpanMatch): void => {
    const { sourceId, target, leaf, text } = region;
    if (leaf && leaf.type !== 'string' && match.matchValue !== text) return;
    const key = regionKeyOf(region);
    if (known.overlaps(key, match.start, match.end)) return;
    const place = `${key}\0${match.start}`;
    if (seen.has(place)) return;
    seen.add(place);
    const id = `${prefix}:${out.length}`;
    out.push(leaf ? makeRawFindingFromJsonLeaf(id, sourceId, target, leaf, match) : { ...match, id, sourceId, target });
  };
}

/** Names that the rules and the model missed or found only a part of. The parts are replaced. */
export function addFullNames(all: RawFinding[], regions: SearchRegion[]): RawFinding[] {
  const known = new SpanIndex(all.filter((f) => !f.needsReview));
  const names: RawFinding[] = [];
  const emit = createEmitter('name', new SpanIndex([]), names);
  for (const region of regions) {
    const matches: TextSpanMatch[] = [];
    scanFullNames(region.text, matches);
    scanJoinedNames(region.text, matches);
    for (const m of matches) {
      if (!known.contains(regionKeyOf(region), m.start, m.end) && !isDirectoryGroup(region.text, m.start)) emit(region, m);
    }
  }
  if (names.length === 0) return all;
  const wider = new SpanIndex(names);
  return all.filter((f) => {
    const { start, end } = spanOf(f);
    return f.userDefined || !wider.contains(findingRegionKey(f), start, end);
  }).concat(names);
}

const isSuggestion = (f: RawFinding): boolean => f.needsReview === true && f.reason === ML_REASON;

/**
 * The model can label two copies of one value differently. Give them one identity, so that the
 * user sees one row and decides once. An earlier decision comes first, then a hidden copy.
 */
export function alignSuggestions(all: RawFinding[], rules: ReviewRules): RawFinding[] {
  const values = new Set(all.filter(isSuggestion).map((f) => f.matchValue));
  if (values.size === 0) return all;
  const rank = (f: RawFinding): number => {
    if (rules.valueDecisions[makeDecisionKey(f.category, f.lookupKey)] !== undefined) return 0;
    return f.needsReview ? 2 : 1;
  };
  const best = new Map<string, { finding: RawFinding; rank: number }>();
  for (const finding of all) {
    if (!values.has(finding.matchValue) || (finding.needsReview && !isSuggestion(finding))) continue;
    const current = best.get(finding.matchValue);
    const next = rank(finding);
    if (!current || next < current.rank) best.set(finding.matchValue, { finding, rank: next });
  }
  return all.map((f) => {
    if (!isSuggestion(f)) return f;
    const { category, lookupKey, labelPrefix } = best.get(f.matchValue)!.finding;
    return { ...f, category, lookupKey, labelPrefix };
  });
}

const WORD_RE = /[\p{L}\p{N}_]+/gu;
const WORD_CHAR_RE = /^[\p{L}\p{N}_]/u;
const LAST_WORD_CHAR_RE = /[\p{L}\p{N}_]$/u;

/** Copies of suggested values that the user chose to hide, also where the model noticed nothing. */
export function findChosenCopies(all: RawFinding[], regions: SearchRegion[], rules: ReviewRules): RawFinding[] {
  const chosen = new Map<string, RawFinding>();
  for (const f of all) {
    if (isSuggestion(f) && !chosen.has(f.matchValue) && reviewDecision(f, rules).action === 'mask') chosen.set(f.matchValue, f);
  }
  if (chosen.size === 0) return [];

  const byFirst = new Map<string, string[]>();
  const others: string[] = [];
  // Longest first, because one place gets one mask.
  for (const value of [...chosen.keys()].sort((a, b) => b.length - a.length)) {
    if (!WORD_CHAR_RE.test(value)) others.push(value);
    else byFirst.set(value[0]!, [...(byFirst.get(value[0]!) ?? []), value]);
  }
  const copies: RawFinding[] = [];
  const emit = createEmitter('chosen', new SpanIndex(all.filter((f) => !f.needsReview || chosen.has(f.matchValue))), copies);
  for (const region of regions) {
    const { text } = region;
    const add = (value: string, start: number): void => {
      const end = start + value.length;
      if (LAST_WORD_CHAR_RE.test(value) && WORD_CHAR_RE.test(text.slice(end, end + 2))) return;
      const { category, lookupKey, labelPrefix, reason } = chosen.get(value)!;
      emit(region, { start, end, category, lookupKey, labelPrefix, reason, severity: 'suggest', needsReview: true, matchValue: value, userDefined: false });
    };
    for (const word of text.matchAll(WORD_RE)) {
      for (const value of byFirst.get(text[word.index]!) ?? []) {
        if (text.startsWith(value, word.index)) add(value, word.index);
      }
    }
    for (const value of others) {
      for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) add(value, at);
    }
  }
  return copies;
}

const SECRET_CATEGORIES = new Set<FindingCategory>(['credential', 'json_secret', 'api_key', 'private_key', 'email']);
const PERSON_LABELS = new Set(['NAME', 'CUSTOMER', 'PATIENT', 'MEMBER', 'USER']);
const MAX_SEEDS = 128;

/** A space in a URL, a file name or a mail header */
const ENCODED_SPACE = '(?: |%20|=20|_|\\+)';

/** Words in names of teams, companies and roles, which are not one person's name. */
const NOT_A_NAME_RE =
  /^(?:all|team|everyone|support|admin|info|user|customer|client|guest|member|patient|order|service|server|error|debug|warn|trace|fatal|https?|json|html|xml|yaml|true|false|null|none|from|subject|date|mail|email|phone|address|street|city|state|country|postal|code|card|token|secret|password|note|view|list|data|file|line|test|demo|prod|staging|local|default|unknown|system|github|gitlab|actions|noreply|hello|dear|thanks|cheers|regards|best|sincerely|corp|inc|ltd|llc|gmbh|bank|group|studio|labs?|university|hospital|clinic|north|south|east|west)$/i;

const isNamePart = (word: string): boolean =>
  /^\p{Lu}[\p{L}\p{M}'’-]{3,31}$/u.test(word) && !isEverydayWord(word) && !NOT_A_NAME_RE.test(word);

/**
 * Find copies of values that were first seen decoded, and the first or last name of a person
 * whose full name was found: `To: Priya Nair` and later `Hi Priya`.
 */
export function findRelatedCopies(
  decoded: RawFinding[],
  all: RawFinding[],
  regions: SearchRegion[],
  rules: ReviewRules,
): RawFinding[] {
  const seeds = new Map<string, { labelPrefix: string; category: FindingCategory; lookupKey: string }>();
  const isKept = (f: RawFinding): boolean =>
    (rules.valueDecisions[makeDecisionKey(f.category, f.lookupKey)] ?? rules.categoryDecisions[f.category]) === 'keep';

  for (const f of decoded) {
    if (seeds.size >= MAX_SEEDS) break;
    const value = f.matchValue.trim();
    const isPerson = PERSON_LABELS.has(f.labelPrefix) && value.includes(' ');
    if (f.needsReview || value.length < 6 || /[\r\n]/.test(value)) continue;
    if (!isPerson && !SECRET_CATEGORIES.has(f.category)) continue;
    if (isPlaceholderValue(value) || NON_SECRET_KV_LITERALS.has(value.toLowerCase()) || isEverydayWord(value)) continue;
    if (seeds.has(value) || isKept(f)) continue;
    seeds.set(value, { labelPrefix: f.labelPrefix, category: f.category, lookupKey: f.lookupKey });
  }
  let parts = 0;
  for (const list of [decoded, all]) {
    for (const f of list) {
      if (parts >= MAX_SEEDS) break;
      if (f.needsReview || !PERSON_LABELS.has(f.labelPrefix) || !/\s/.test(f.matchValue) || isKept(f)) continue;
      const words = f.matchValue.split(/[\s,()"]+/).filter(Boolean);
      if (words.length > 5 || words.some((w) => NOT_A_NAME_RE.test(w))) continue;
      for (const word of words) {
        if (seeds.has(word) || !isNamePart(word)) continue;
        seeds.set(word, { labelPrefix: 'NAME', category: 'identifier', lookupKey: word });
        parts++;
      }
    }
  }
  if (seeds.size === 0) return [];

  const alternatives = [...seeds.keys()]
    .sort((a, b) => b.length - a.length)
    .map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, ENCODED_SPACE));
  const copies = new RegExp(`(?:(?<![\\p{L}\\p{N}_./-])|(?<=%20|=20|_(?=\\p{Lu}\\p{Ll}*(?:%20|=20|_))))(?:${alternatives.join('|')})(?![\\p{L}\\p{N}/-]|_(?!\\p{L}))`, 'gu');
  const out: RawFinding[] = [];
  const emit = createEmitter('related', new SpanIndex(all.filter((f) => !f.needsReview)), out);
  for (const region of regions) {
    if (region.text.length < 4) continue;
    for (const m of region.text.matchAll(copies)) {
      const value = m[0];
      const seed = seeds.get(value) ?? seeds.get(value.replace(/%20|=20|[_+]/g, ' '))!;
      // In `Robin Lamp` or `Lake Robin` the word is part of a different name.
      const isPart = !value.includes(' ') && seed.labelPrefix === 'NAME';
      const after = region.text.slice(m.index + value.length, m.index + value.length + 3);
      const before = region.text.slice(Math.max(0, m.index - 24), m.index);
      if (isPart && (/^ \p{Lu}\p{Ll}/u.test(after) ||
          (/\p{Lu}\p{Ll}+ $/u.test(before) && !/(?:Hi|Hello|Dear|Hey|Mr|Mrs|Ms|Dr|Thanks|Bonjour) $/.test(before)))) continue;
      emit(region, {
        ...seed,
        start: m.index,
        end: m.index + value.length,
        severity: SECRET_CATEGORIES.has(seed.category) ? 'mask' : 'suggest',
        reason: 'Copy of a value found elsewhere in this text',
        matchValue: value,
        userDefined: false,
      });
    }
  }
  return out;
}

const REACH = 160;
const NEAR_CARD = [
  [/\b(?:security[ \t]+code|cvv2?|cvc2?|cid)["']?[ \t]*(?:is|:|=)?[ \t]*["']?(\d{3,4})\b/gi, 'CVV', 'Card security code near a card number'],
  [/\b(?:exp(?:iry|ires|iration)?|valid[ \t_-]?thru)(?:[ \t_-]*date)?["']?[ \t]*[:=]?[ \t]*["']?((?:0[1-9]|1[0-2])[/-](?:20)?\d{2})\b/gi, 'EXPIRY', 'Card expiry date near a card number'],
] as const;
const NEAR_BANK_CODE = [
  [/\b(?:acct|account)(?:[ \t_-]*(?:no|num|number|#))?\.?["']?[ \t]*[:=#]?[ \t]*["']?(\d{7,17})\b/gi, 'ACCOUNT', 'Bank account number near a bank code'],
] as const;

/** Short numbers mean little alone. Beside a card number or a bank code they complete it. */
export function findCompanions(findings: RawFinding[], regions: SearchRegion[]): RawFinding[] {
  const anchors = findings.filter((f) => /^(?:CARD|BANK_CODE|IBAN)$/.test(f.labelPrefix) && !f.needsReview);
  if (anchors.length === 0) return [];
  const byKey = new Map(regions.map((r) => [regionKeyOf(r), r]));
  const out: RawFinding[] = [];
  const emit = createEmitter('companion', new SpanIndex(findings.filter((f) => !f.needsReview)), out);
  for (const f of anchors) {
    const region = byKey.get(findingRegionKey(f));
    if (!region) continue;
    const span = spanOf(f);
    const from = Math.max(0, span.start - REACH);
    const near = region.text.slice(from, span.end + REACH);
    const isCard = f.labelPrefix === 'CARD';
    for (const [re, labelPrefix, reason] of isCard ? NEAR_CARD : NEAR_BANK_CODE) {
      for (const m of near.matchAll(re)) {
        const value = m[1]!;
        if (PLACEHOLDER_TOKEN_RE.test(value)) continue;
        const start = from + m.index + m[0].lastIndexOf(value);
        emit(region, {
          start, end: start + value.length, labelPrefix, reason,
          category: isCard ? 'credential' : 'identifier',
          severity: 'mask', matchValue: value, lookupKey: value, userDefined: false,
        });
      }
    }
  }
  return out;
}
