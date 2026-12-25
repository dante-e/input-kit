import { stripAnsiForScan } from '../cleanup.ts';
import type { JsonValueNode } from '../json-cst.ts';
import { makeDecisionKey } from '../review.ts';
import type {
  CustomFieldRule,
  FindingCategory,
  FindingTarget,
  RawFinding,
  ReviewRules,
  SourceItem,
} from '../types.ts';
import {
  scanApiKeys,
  scanAuthHeaders,
  scanBearerTokens,
  scanCommandLineSecrets,
  scanKeyValueAssignments,
  scanPrivateKeys,
  scanUrlCredentials,
  scanXmlFields,
} from './credentials.ts';
import {
  scanCardNumbers,
  scanEncodedPhoneNumbers,
  scanIdentifiers,
  scanPhoneNumbers,
  scanColonBytes,
  scanSins,
  scanSsns,
  scanUserDirs,
} from './identifiers.ts';
import { scanMlCandidates } from './ml/index.ts';
import { widenToWholeValues } from './ml/whole-values.ts';
import { detectJsonFindings, makeRawFindingFromJsonLeaf, scanEmbeddedJsonFields } from './json.ts';
import { scanEmails, scanEncodedEmails, scanHostnames, scanIps } from './network.ts';
import { buildCustomFieldMap, scanCustomLiterals } from './rules.ts';
import {
  NON_SECRET_KV_LITERALS,
  PLACEHOLDER_TOKEN_RE,
  type SearchRegion,
  type TextSpanMatch,
} from './shared.ts';

/** Runs every rule on the text without its ANSI codes and returns spans in the original text. */
function runTextDetectors(
  text: string,
  rules: ReviewRules,
  customFieldMap: Map<string, CustomFieldRule>,
): TextSpanMatch[] {
  const plain = stripAnsiForScan(text);
  if (!plain) return runPlainTextDetectors(text, rules, customFieldMap);
  return runPlainTextDetectors(plain.text, rules, customFieldMap).map((match) => ({
    ...match,
    ...plain.toOriginal(match.start, match.end),
  }));
}

function runPlainTextDetectors(
  text: string,
  rules: ReviewRules,
  customFieldMap: Map<string, CustomFieldRule>,
): TextSpanMatch[] {
  const matches: TextSpanMatch[] = [];
  if (text.length === 0) return matches;

  scanPrivateKeys(text, matches);
  scanAuthHeaders(text, matches);
  scanBearerTokens(text, matches);
  const beforeUrls = matches.length;
  scanUrlCredentials(text, matches);
  const urlCredentials = matches.slice(beforeUrls);
  scanKeyValueAssignments(text, customFieldMap, matches);
  scanXmlFields(text, matches);
  scanCommandLineSecrets(text, matches);
  scanApiKeys(text, matches);
  const emails: TextSpanMatch[] = [];
  scanEmails(text, emails);
  let url = 0;
  for (const email of emails) {
    // In user:p@ss@host the end of the password and the host look like an email.
    // Both lists are in text order.
    while (url < urlCredentials.length && urlCredentials[url]!.end <= email.start) url++;
    if (url < urlCredentials.length && email.start >= urlCredentials[url]!.start) continue;
    matches.push(email);
  }
  scanEncodedEmails(text, matches);
  scanCardNumbers(text, matches);
  scanSsns(text, matches);
  scanSins(text, matches);
  scanColonBytes(text, matches);
  scanIps(text, matches);
  scanUserDirs(text, matches);
  scanHostnames(text, matches);
  scanPhoneNumbers(text, matches);
  scanEncodedPhoneNumbers(text, matches);
  scanIdentifiers(text, matches);
  scanCustomLiterals(text, rules, matches);

  return matches;
}

export function detectTextFindings(params: {
  sourceId: string;
  target: FindingTarget;
  text: string;
  jsonValid: boolean;
  rules: ReviewRules;
  onRegion?: (text: string, leaf?: JsonValueNode) => void;
}): RawFinding[] {
  const { sourceId, target, text, jsonValid, rules } = params;
  if (text.length === 0) return [];

  const customFieldMap = buildCustomFieldMap(rules);
  let seq = 0;
  const nextId = (): string => `${sourceId}:${target}:${seq++}`;

  if (jsonValid && target === 'content') {
    const jsonFindings = detectJsonFindings({
      sourceId,
      target,
      text,
      customFieldMap,
      nextId,
      scanText: (decoded) => runTextDetectors(decoded, rules, customFieldMap),
      onRegion: params.onRegion,
    });
    if (jsonFindings !== null) return jsonFindings;
  }

  const findings: RawFinding[] = [];
  params.onRegion?.(text);
  const matches = runTextDetectors(text, rules, customFieldMap);
  if (target === 'content') scanEmbeddedJsonFields(text, matches);
  for (const match of matches) {
    findings.push({
      id: nextId(),
      sourceId,
      target,
      quoteReplacement: match.quoteReplacement,
      start: match.start,
      end: match.end,
      category: match.category,
      severity: match.severity,
      reason: match.reason,
      matchValue: match.matchValue,
      lookupKey: match.lookupKey,
      labelPrefix: match.labelPrefix,
      userDefined: match.userDefined,
    });
  }

  return findings;
}

function isAmbiguous(value: string): boolean {
  return value.length < 6 || NON_SECRET_KV_LITERALS.has(value.toLowerCase()) ||
    /^(password|secret|default|welcome|example|testing|changeme|admin|public|private|access|token|123456)$/i.test(value);
}

/** Run every rule and also return the text regions they searched. */
export function collectRuleFindings(
  sources: SourceItem[],
  rules: ReviewRules,
): { findings: RawFinding[]; regions: SearchRegion[] } {
  const all: RawFinding[] = [];
  const regions: SearchRegion[] = [];
  for (const source of sources) {
    if (source.excluded) continue;
    for (const target of ['content', 'name'] as const) {
      const findings = detectTextFindings({
        sourceId: source.id,
        target,
        text: source[target],
        jsonValid: target === 'content' && source.jsonValid,
        rules,
        onRegion: (text, leaf) => regions.push({ sourceId: source.id, target, text, leaf }),
      });
      for (const finding of findings) all.push(finding);
    }
  }

  addRepeatedCredentials(all, regions, rules);
  return { findings: all, regions };
}

export function detectAllFindings(
  sources: SourceItem[],
  rules: ReviewRules,
  options: { experimentalMl?: boolean } = {},
): RawFinding[] {
  // Rules, repeated credentials and the model all read the same text without ANSI
  // codes, so none of them sees a value that the others see differently.
  const plainTexts = new Map<string, NonNullable<ReturnType<typeof stripAnsiForScan>>>();
  const plainSources = sources.map((source) => {
    const plain = source.excluded || source.jsonValid ? null : stripAnsiForScan(source.content);
    if (!plain) return source;
    plainTexts.set(source.id, plain);
    return { ...source, content: plain.text };
  });

  const { findings, regions } = collectRuleFindings(plainSources, rules);
  const modelFindings =
    options.experimentalMl === false
      ? []
      : widenToWholeValues(scanMlCandidates(regions, findings), regions);
  askAboutUnsureModelFindings(modelFindings, sources);
  const all = findings.concat(modelFindings, findModelValueCopies(modelFindings, regions));
  if (plainTexts.size === 0) return all;
  return all.map((finding) => {
    const plain = finding.target === 'content' ? plainTexts.get(finding.sourceId) : undefined;
    return plain ? { ...finding, ...plain.toOriginal(finding.start, finding.end) } : finding;
  });
}

/** Code and settings beside a sensitive name: `password = await prompt()`, `PASSWORD_ENABLED=yes` */
const PLAIN_WORD_RE = /^(?:async|await|function|new|return|typeof|yield|yes|no|on|off|enabled|disabled)$/i;

/** Config and structured data extensions that are NOT source code, so ML auto-masks them. */
const DATA_CONFIG_EXT_RE = /\.(?:ya?ml|toml|xml|properties|ini|conf|cfg|env)$/i;

/**
 * The model learned from logs. In code and Markdown it often flags ordinary names, such as
 * `text.slice`, and a mask there would break the code. Ask first, unless the same value is
 * masked elsewhere. Structured data/config files (YAML, TOML, XML, properties) stay auto-masked.
 */
function askAboutUnsureModelFindings(modelFindings: RawFinding[], sources: SourceItem[]): void {
  const notLogs = new Set(
    sources
      .filter((s) => (s.format === 'code' || s.format === 'markdown') && !DATA_CONFIG_EXT_RE.test(s.name))
      .map((s) => s.id),
  );
  const isUnsure = (f: RawFinding) =>
    (f.target === 'content' && notLogs.has(f.sourceId)) || PLAIN_WORD_RE.test(f.matchValue);
  const masked = new Set(modelFindings.filter((f) => !isUnsure(f) && !f.needsReview).map((f) => f.matchValue));
  for (const finding of modelFindings) {
    if (isUnsure(finding) && !masked.has(finding.matchValue)) finding.needsReview = true;
  }
}

const COPY_PREFIX_LENGTH = 5;

/**
 * The model reads the text around a value, so it can miss a copy in another place.
 * Find the copies, so that a value never shows next to its own label.
 */
function findModelValueCopies(modelFindings: RawFinding[], regions: SearchRegion[]): RawFinding[] {
  const byPrefix = new Map<string, Map<string, RawFinding>>();
  for (const finding of modelFindings) {
    if (finding.needsReview) continue;
    const value = finding.matchValue;
    // A copy of a short or ordinary word is often a different thing.
    if (value.length < COPY_PREFIX_LENGTH || !/[\dA-Z]/.test(value) || !/^\w/.test(value)) continue;
    const prefix = value.slice(0, COPY_PREFIX_LENGTH);
    const values = byPrefix.get(prefix) ?? new Map<string, RawFinding>();
    if (!values.has(value)) values.set(value, finding);
    byPrefix.set(prefix, values);
  }
  const copies: RawFinding[] = [];
  if (byPrefix.size === 0) return copies;
  const location = (f: RawFinding) =>
    JSON.stringify([f.sourceId, f.target, f.jsonInfo?.rawStart, f.jsonInfo?.innerStart ?? f.start]);
  const found = new Set(modelFindings.map(location));

  for (const { sourceId, target, text, leaf } of regions) {
    for (const word of text.matchAll(/\w+/g)) {
      const start = word.index;
      const values = byPrefix.get(text.slice(start, start + COPY_PREFIX_LENGTH));
      if (!values) continue;
      for (const [value, seed] of values) {
        const end = start + value.length;
        if (!text.startsWith(value, start) || /\w/.test(text.charAt(end))) continue;
        if (leaf && leaf.type !== 'string' && value !== text) continue;
        const id = `ml-copy:${copies.length}`;
        const match: TextSpanMatch = {
          start, end, matchValue: value, lookupKey: seed.lookupKey, labelPrefix: seed.labelPrefix,
          category: seed.category, severity: 'suggest', reason: seed.reason, userDefined: false,
        };
        const copy = leaf
          ? makeRawFindingFromJsonLeaf(id, sourceId, target, leaf, match)
          : { ...match, id, sourceId, target };
        if (!found.has(location(copy))) copies.push(copy);
      }
    }
  }
  return copies;
}

function addRepeatedCredentials(all: RawFinding[], regions: SearchRegion[], rules: ReviewRules): void {
  // Build from this run only. A stable choice of seed keeps labels independent
  // of source order when multiple detectors recognize the same literal.
  const categories = new Set<FindingCategory>(['credential', 'json_secret', 'api_key', 'private_key']);
  const seeds = new Map<string, RawFinding>();
  const originals = new Set<string>();
  const location = (f: RawFinding) => JSON.stringify([
    f.sourceId, f.target, f.jsonInfo?.rawStart,
    f.jsonInfo?.innerStart ?? (f.jsonInfo ? 0 : f.start), f.matchValue.length,
  ]);
  for (const f of all) {
    if (!categories.has(f.category)) continue;
    const value = f.matchValue;
    if (!value.trim() || PLACEHOLDER_TOKEN_RE.test(value)) continue;
    originals.add(location(f));
    const prev = seeds.get(value);
    if (!prev || f.labelPrefix < prev.labelPrefix ||
        (f.labelPrefix === prev.labelPrefix && f.category < prev.category)) seeds.set(value, f);
  }
  if (!seeds.size) return;
  for (const f of all) {
    const seed = seeds.get(f.matchValue);
    if (seed && categories.has(f.category)) {
      f.labelPrefix = seed.labelPrefix;
    }
  }

  // Bound the number of prefix lengths even for large sets of distinct secrets.
  // Confirm the complete literal before emitting a match.
  const byLength = new Map<number, Map<string, RawFinding[]>>();
  for (const [value, seed] of seeds) {
    const decision = rules.valueDecisions[makeDecisionKey(seed.category, value)]
      ?? rules.categoryDecisions[seed.category];
    if (decision === 'keep') continue;
    const prefix = value.slice(0, 12);
    const index = byLength.get(prefix.length) ?? new Map<string, RawFinding[]>();
    const bucket = index.get(prefix) ?? [];
    bucket.push(seed);
    index.set(prefix, bucket);
    byLength.set(prefix.length, index);
  }

  for (const { sourceId, target, text, leaf } of regions) {
    for (const [length, index] of byLength) {
      for (let start = 0; start <= text.length - length; start++) {
        const candidates = index.get(text.slice(start, start + length));
        if (!candidates) continue;
        for (const seed of candidates) {
          const value = seed.matchValue;
          if (!text.startsWith(value, start)) continue;
          if (leaf && leaf.type !== 'string' && value !== text) continue;
          const ambiguous = isAmbiguous(value);
          const end = start + value.length;
          // Avoid turning every letter or digit inside unrelated words into a suggestion.
          if (ambiguous && (/\w/.test(text.charAt(start - 1)) || /\w/.test(text.charAt(end)))) continue;
          const match: TextSpanMatch = {
            start, end, matchValue: value, lookupKey: value, labelPrefix: seed.labelPrefix,
            category: ambiguous ? 'possible_credential' : seed.category,
            severity: ambiguous ? 'suggest' : 'mask',
            needsReview: ambiguous,
            reason: 'Exact copy of a detected credential', userDefined: false,
          };
          const id = 'repeat:' + all.length;
          const finding = leaf
            ? makeRawFindingFromJsonLeaf(id, sourceId, target, leaf, match)
            : { ...match, id, sourceId, target };
          if (!originals.has(location(finding))) all.push(finding);
        }
      }
    }
  }
}
