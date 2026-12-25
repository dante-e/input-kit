import { parseJsonCst, type JsonValueNode } from '../json-cst.ts';
import type {
  CustomFieldRule,
  FindingTarget,
  JsonSpanInfo,
  RawFinding,
} from '../types.ts';
import { scanCardNumbers } from './identifiers.ts';
import { getIdentifierKeyPrefix, getSensitiveKeyPrefix, isSensitiveJsonKey } from './rules.ts';
import {
  PLACEHOLDER_TOKEN_RE,
  normalizeFieldKey,
  normalizeLookupKey,
  sanitizeLabelPrefix,
  type TextSpanMatch,
} from './shared.ts';

/** Numeric LLM token counts (input_tokens: 512, max_tokens: 4096, tokens: 600) are metrics, not secrets. */
function isNumericTokenCount(key: string, valueType: string): boolean {
  return valueType === 'number' && /(?:^|[_-])tokens$/i.test(key);
}

// Scan field spans directly so prefixes, adjacent records and whitespace survive.
// Consume escaped characters in pairs so an escaped quote cannot end a value.
export function scanEmbeddedJsonFields(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('"') || !text.includes(':')) return;
  const field = /(?<!\\)"((?:[^"\\\r\n]|\\[^\r\n])*)"\s*:\s*/g;
  const scalar = /"(?:[^"\\\r\n]|\\[^\r\n])*"|(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false)(?=[\s,}\]]|$)/y;
  let match: RegExpExecArray | null;
  while ((match = field.exec(text)) !== null) {
    let key = match[1]!;
    if (key.includes('\\')) {
      const parsed = parseJsonCst('"' + key + '"');
      if (!parsed.valid) continue;
      key = parsed.leaves[0]!.decodedValue;
    }
    if (!isSensitiveJsonKey(key)) continue;
    scalar.lastIndex = field.lastIndex;
    const value = scalar.exec(text);
    if (!value) continue;
    field.lastIndex = scalar.lastIndex;
    const parsed = parseJsonCst(value[0]);
    if (!parsed.valid) continue;
    const leaf = parsed.leaves[0]!;
    if (!leaf.decodedValue || isNumericTokenCount(key, leaf.type)) continue;
    const inset = leaf.type === 'string' ? 1 : 0;
    out.push({
      quoteReplacement: inset === 0,
      start: value.index + inset,
      end: scalar.lastIndex - inset,
      category: 'json_secret',
      severity: 'mask',
      reason: 'Sensitive JSON key "' + key + '" detected',
      matchValue: leaf.decodedValue,
      lookupKey: normalizeLookupKey('json_secret', leaf.decodedValue),
      labelPrefix: getSensitiveKeyPrefix(key),
      userDefined: false,
    });
  }
}

export function makeRawFindingFromJsonLeaf(
  id: string,
  sourceId: string,
  target: FindingTarget,
  leaf: JsonValueNode,
  match: TextSpanMatch,
): RawFinding {
  const isWholeValue = match.start === 0 && match.end === leaf.decodedValue.length;
  const start = isWholeValue
    ? leaf.rawStart
    : Math.min(leaf.rawEnd, Math.max(leaf.rawStart, leaf.rawStart + 1 + match.start));
  const end = isWholeValue
    ? leaf.rawEnd
    : Math.min(leaf.rawEnd, Math.max(start, leaf.rawStart + 1 + match.end));

  const jsonInfo: JsonSpanInfo = {
    rawStart: leaf.rawStart,
    rawEnd: leaf.rawEnd,
    valueType: leaf.type,
    decodedValue: leaf.decodedValue,
    innerStart: match.start,
    innerEnd: match.end,
    keyName: leaf.keyName,
  };

  return {
    id,
    sourceId,
    target,
    start,
    end,
    category: match.category,
    severity: match.severity,
    reason: match.reason,
    matchValue: match.matchValue,
    lookupKey: match.lookupKey,
    labelPrefix: match.labelPrefix,
    userDefined: match.userDefined,
    needsReview: match.needsReview,
    jsonInfo,
  };
}

export function detectJsonFindings(params: {
  sourceId: string;
  target: FindingTarget;
  text: string;
  customFieldMap: Map<string, CustomFieldRule>;
  nextId: () => string;
  scanText: (text: string) => TextSpanMatch[];
  onRegion?: (text: string, leaf?: JsonValueNode) => void;
}): RawFinding[] | null {
  const { sourceId, target, text, customFieldMap, nextId, scanText, onRegion } = params;
  const parsed = parseJsonCst(text);
  if (!parsed.valid) return null;

  const findings: RawFinding[] = [];
  for (const leaf of parsed.leaves) {
    if (leaf.type === 'null') continue;
    if (leaf.type === 'string' && leaf.decodedValue.length === 0) continue;

    onRegion?.(leaf.decodedValue, leaf);
    const normKey = leaf.keyName !== undefined ? normalizeFieldKey(leaf.keyName) : '';
    const wholeJsonInfo: JsonSpanInfo = {
      rawStart: leaf.rawStart,
      rawEnd: leaf.rawEnd,
      valueType: leaf.type,
      decodedValue: leaf.decodedValue,
      keyName: leaf.keyName,
    };

    // 1. Custom field rule on JSON key
    const customRule = normKey.length > 0 ? customFieldMap.get(normKey) : undefined;
    if (customRule) {
      findings.push({
        id: nextId(),
        sourceId,
        target,
        start: leaf.rawStart,
        end: leaf.rawEnd,
        category: 'custom_field',
        severity: 'mask',
        reason: `Custom JSON field "${customRule.fieldName}" matched`,
        matchValue: leaf.decodedValue,
        lookupKey: normalizeLookupKey('custom_field', leaf.decodedValue),
        labelPrefix: sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD'),
        userDefined: true,
        jsonInfo: wholeJsonInfo,
      });
    }

    // 2. Built-in sensitive JSON key
    if (
      leaf.keyName !== undefined &&
      isSensitiveJsonKey(leaf.keyName) &&
      !isNumericTokenCount(leaf.keyName, leaf.type)
    ) {
      findings.push({
        id: nextId(),
        sourceId,
        target,
        start: leaf.rawStart,
        end: leaf.rawEnd,
        category: 'json_secret',
        severity: 'mask',
        reason: `Sensitive JSON key "${leaf.keyName}" detected`,
        matchValue: leaf.decodedValue,
        lookupKey: normalizeLookupKey('json_secret', leaf.decodedValue),
        labelPrefix: getSensitiveKeyPrefix(leaf.keyName),
        userDefined: false,
        jsonInfo: wholeJsonInfo,
      });
    }

    // 3. Identifier JSON key (suggest only)
    const idPrefix = leaf.keyName !== undefined ? getIdentifierKeyPrefix(leaf.keyName) : undefined;
    if (
      idPrefix &&
      (leaf.type === 'string' || leaf.type === 'number') &&
      !PLACEHOLDER_TOKEN_RE.test(leaf.decodedValue)
    ) {
      findings.push({
        id: nextId(),
        sourceId,
        target,
        start: leaf.rawStart,
        end: leaf.rawEnd,
        category: 'identifier',
        severity: 'suggest',
        reason: `Identifier JSON key "${leaf.keyName}" detected`,
        matchValue: leaf.decodedValue,
        lookupKey: normalizeLookupKey('identifier', leaf.decodedValue),
        labelPrefix: idPrefix,
        userDefined: false,
        jsonInfo: wholeJsonInfo,
      });
    }

    // A card number stored as a JSON number
    if (leaf.type === 'number') {
      const cards: TextSpanMatch[] = [];
      scanCardNumbers(leaf.decodedValue, cards);
      for (const match of cards) {
        findings.push(makeRawFindingFromJsonLeaf(nextId(), sourceId, target, leaf, match));
      }
    }

    // 4. Scan decoded JSON string value with all text & custom literal detectors
    if (leaf.type === 'string') {
      const innerMatches = scanText(leaf.decodedValue);
      for (const match of innerMatches) {
        findings.push(makeRawFindingFromJsonLeaf(nextId(), sourceId, target, leaf, match));
      }
    }
  }
  return findings;
}
