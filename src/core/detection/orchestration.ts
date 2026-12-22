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
  scanKeyValueAssignments,
  scanPrivateKeys,
  scanUrlCredentials,
} from './credentials.ts';
import { scanIdentifiers, scanPhoneNumbers, scanUserDirs } from './identifiers.ts';
import { scanMlCandidates } from './ml/index.ts';
import { detectJsonFindings, makeRawFindingFromJsonLeaf, scanEmbeddedJsonFields } from './json.ts';
import { scanEmails, scanHostnames, scanIps } from './network.ts';
import { buildCustomFieldMap, scanCustomLiterals } from './rules.ts';
import {
  NON_SECRET_KV_LITERALS,
  PLACEHOLDER_TOKEN_RE,
  type SearchRegion,
  type TextSpanMatch,
} from './shared.ts';

function runTextDetectors(
  text: string,
  rules: ReviewRules,
  customFieldMap: Map<string, CustomFieldRule>,
): TextSpanMatch[] {
  const matches: TextSpanMatch[] = [];
  if (text.length === 0) return matches;

  scanPrivateKeys(text, matches);
  scanAuthHeaders(text, matches);
  scanUrlCredentials(text, matches);
  scanKeyValueAssignments(text, customFieldMap, matches);
  scanApiKeys(text, matches);
  scanEmails(text, matches);
  scanIps(text, matches);
  scanUserDirs(text, matches);
  scanHostnames(text, matches);
  scanPhoneNumbers(text, matches);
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
  const { findings, regions } = collectRuleFindings(sources, rules);
  if (options.experimentalMl === false) return findings;
  return findings.concat(scanMlCandidates(regions, findings));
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
