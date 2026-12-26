import { parseJsonCst, type JsonValueNode } from '../json-cst.ts';
import type {
  CustomFieldRule,
  FindingTarget,
  JsonSpanInfo,
  RawFinding,
} from '../types.ts';
import { passesAbaRouting, scanCardNumbers } from './identifiers.ts';
import { scanPhrases } from './phrases.ts';
import { getIdentifierKeyPrefix, getSensitiveKeyPrefix, isSensitiveJsonKey } from './rules.ts';
import {
  PLACEHOLDER_TOKEN_RE,
  isPlaceholderValue,
  normalizeFieldKey,
  normalizeLookupKey,
  sanitizeLabelPrefix,
  type TextSpanMatch,
} from './shared.ts';

/** Numeric LLM token counts (input_tokens: 512, max_tokens: 4096, tokens: 600) are metrics, not secrets. */
function isNumericTokenCount(key: string, valueType: string): boolean {
  return valueType === 'number' && /(?:^|[_-])tokens$/i.test(key);
}

/** MongoDB / Prisma filter operator keys and Spring Boot Actuator `{ "value": "..." }` wrappers. */
const QUERY_OPERATOR_KEY_RE = /^(?:\$(?:eq|ne|gt|gte|lt|lte|in|nin|regex)|equals|not|contains|startsWith|endsWith|value)$/;
/** Parent keys whose child `key` holds a signing/encryption secret (e.g. `Jwt.Key` in appsettings.json). */
const SECRET_KEY_PARENTS = new Set(['jwt', 'oauth', 'signing', 'encryption', 'hmac', 'cipher']);
const JSON_SIN_KEY_RE = /^(?:(?:ca_?)?sin\d*|socialinsurancenumber|socialinsurance)$/i;

/** English UI label / i18n copy under a sensitive key (e.g. `en.json` `"password": "Enter your password"`). */
const UI_PROMPT_COPY_RE =
  /^(?:enter|type|input|paste|reset|confirm|re-?enter|forgot|change|create|choose|set|your|invalid|missing|required|social security number|email address|phone number|credit card)\b/i;

function isUiPromptCopy(value: string): boolean {
  return value.includes(' ') && UI_PROMPT_COPY_RE.test(value) && !/[\d!@#$%^&*_+=~:/\\]/.test(value);
}

const JSON_SIN_VALUE_RE = /^\d{3}([ -]?)\d{3}\1\d{3}$/;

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
    if (!isSensitiveJsonKey(key)) {
      // Embedded `.docker/config.json` auth inside `"auths":{...:{"auth":"<base64>"}}`
      if (key === 'auth' && text.slice(Math.max(0, match.index - 160), match.index).includes('"auths"')) {
        scalar.lastIndex = field.lastIndex;
        const val = scalar.exec(text);
        if (val) {
          field.lastIndex = scalar.lastIndex;
          const parsed = parseJsonCst(val[0]);
          if (parsed.valid && parsed.leaves[0]?.type === 'string' && /^[A-Za-z0-9+/]{12,}={0,2}$/.test(parsed.leaves[0].decodedValue)) {
            out.push({
              start: val.index + 1,
              end: scalar.lastIndex - 1,
              category: 'json_secret',
              severity: 'mask',
              reason: 'Docker registry auth credential detected',
              matchValue: parsed.leaves[0].decodedValue,
              lookupKey: normalizeLookupKey('json_secret', parsed.leaves[0].decodedValue),
              labelPrefix: 'CREDENTIAL',
              userDefined: false,
            });
          }
        }
      }
      continue;
    }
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

const PHRASE_KEY_RE =
  /salary|wage|compensation|hetu|fiscale|^nif$|curp|bsn|cedula|personnummer|passport|^(?:dni|nie|nino|cpf|pesel)$|birth|^dob$|plate|licen[cs]e|policy|employee|member|insurance|loyalty|code|passcode|otp|mnemonic|seed|recovery/i;
const PERSON_NAME_KEY_RE = /^(?:customer|client|patient|employee|contact|holder|recipient|full|first|last|given|family|user)name$|^surname$/;
const CJK_NAME_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー々]{1,8}(?:[ 　・][\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー々]{1,8})?$/u;
const PERSONAL_KEY_RE = /^(?:email|emailaddress|phone|phonenumber|mobile|dob|birthdate|dateofbirth|ssn|sin|password|username|surname)$/;

function hasPersonalSibling(leaves: JsonValueNode[], index: number): boolean {
  const parent = leaves[index]!.parentKey;
  for (let i = Math.max(0, index - 5); i < Math.min(leaves.length, index + 6); i++) {
    const other = leaves[i]!;
    // Only strings know their parent key.
    if (i === index || other.type !== 'string' || other.parentKey !== parent || other.keyName === undefined) continue;
    if (PERSONAL_KEY_RE.test(normalizeFieldKey(other.keyName))) return true;
  }
  return false;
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
  for (const [index, leaf] of parsed.leaves.entries()) {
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

    // 2. Built-in sensitive JSON key (including MongoDB/Prisma query operators, Spring Actuator `{ value }`, Jwt.Key, .docker/config.json auth)
    const parentNorm = leaf.parentKey !== undefined ? normalizeFieldKey(leaf.parentKey) : '';
    const effectiveSensitiveKey =
      leaf.keyName !== undefined && isSensitiveJsonKey(leaf.keyName)
        ? leaf.keyName
        : leaf.keyName !== undefined &&
            QUERY_OPERATOR_KEY_RE.test(leaf.keyName) &&
            leaf.parentKey !== undefined &&
            isSensitiveJsonKey(leaf.parentKey)
          ? leaf.parentKey
          : normKey === 'key' && SECRET_KEY_PARENTS.has(parentNorm) && leaf.type === 'string'
            ? `${leaf.parentKey}_key`
            : normKey === 'auth' && leaf.type === 'string' && /^[A-Za-z0-9+/]{12,}={0,2}$/.test(leaf.decodedValue)
              ? 'authorization'
              : undefined;
    if (
      effectiveSensitiveKey !== undefined &&
      !isNumericTokenCount(effectiveSensitiveKey, leaf.type)
    ) {
      const uiCopy = leaf.type === 'string' && isUiPromptCopy(leaf.decodedValue);
      findings.push({
        id: nextId(),
        sourceId,
        target,
        start: leaf.rawStart,
        end: leaf.rawEnd,
        category: uiCopy ? 'possible_credential' : 'json_secret',
        severity: uiCopy ? 'suggest' : 'mask',
        needsReview: uiCopy || undefined,
        reason: `Sensitive JSON key "${effectiveSensitiveKey}" detected`,
        matchValue: leaf.decodedValue,
        lookupKey: normalizeLookupKey('json_secret', leaf.decodedValue),
        labelPrefix: getSensitiveKeyPrefix(effectiveSensitiveKey),
        userDefined: false,
        jsonInfo: wholeJsonInfo,
      });
    }

    // 2a. A name written without capitals, such as 张伟, in a field for a person
    if (leaf.type === 'string' && PERSON_NAME_KEY_RE.test(normKey) && CJK_NAME_RE.test(leaf.decodedValue)) {
      findings.push({
        id: nextId(),
        sourceId,
        target,
        start: leaf.rawStart,
        end: leaf.rawEnd,
        category: 'identifier',
        severity: 'mask',
        reason: 'Name field detected',
        matchValue: leaf.decodedValue,
        lookupKey: leaf.decodedValue,
        labelPrefix: 'NAME',
        userDefined: false,
        jsonInfo: wholeJsonInfo,
      });
    }

    // 2b. Canadian SIN & US ABA routing numbers stored under dedicated JSON keys
    if (
      JSON_SIN_KEY_RE.test(normKey) &&
      JSON_SIN_VALUE_RE.test(leaf.decodedValue)
    ) {
      findings.push({
        id: nextId(),
        sourceId,
        target,
        start: leaf.rawStart,
        end: leaf.rawEnd,
        category: 'identifier',
        severity: 'mask',
        reason: 'Social Insurance number detected',
        matchValue: leaf.decodedValue,
        lookupKey: leaf.decodedValue.replace(/\D/g, ''),
        labelPrefix: 'SIN',
        userDefined: false,
        jsonInfo: wholeJsonInfo,
      });
    } else if (
      /(?:aba|routing)/.test(normKey) &&
      /^\d{9}$/.test(leaf.decodedValue) &&
      passesAbaRouting(leaf.decodedValue)
    ) {
      findings.push({
        id: nextId(),
        sourceId,
        target,
        start: leaf.rawStart,
        end: leaf.rawEnd,
        category: 'identifier',
        severity: 'mask',
        reason: 'ABA bank routing number detected',
        matchValue: leaf.decodedValue,
        lookupKey: leaf.decodedValue,
        labelPrefix: 'BANK_CODE',
        userDefined: false,
        jsonInfo: wholeJsonInfo,
      });
    }

    // 2c. FHIR R4 JSON PII paths (`HumanName.family`/`given`/`text` under `name`, `Address.line`/`text`/`postalCode`/`city` under `address`, `birthDate`)
    if (leaf.type === 'string' && leaf.decodedValue.length >= 2 && !isPlaceholderValue(leaf.decodedValue)) {
      let fhirLabel: string | undefined;
      let fhirReason: string | undefined;
      if (parentNorm === 'name' && (normKey === 'family' || normKey === 'given' || normKey === 'text')) {
        fhirLabel = 'NAME';
        fhirReason = 'FHIR personal name detected';
      } else if (parentNorm === 'address' && (normKey === 'line' || normKey === 'text')) {
        fhirLabel = 'ADDRESS';
        fhirReason = 'FHIR address detected';
      } else if (parentNorm === 'address' && normKey === 'postalcode') {
        fhirLabel = 'POSTAL';
        fhirReason = 'FHIR postal code detected';
      } else if (parentNorm === 'address' && normKey === 'city') {
        fhirLabel = 'CITY';
        fhirReason = 'FHIR city detected';
      } else if (normKey === 'birthdate' && /^\d{4}-\d{2}-\d{2}$/.test(leaf.decodedValue)) {
        fhirLabel = 'DOB';
        fhirReason = 'FHIR birthDate detected';
      }
      if (fhirLabel) {
        findings.push({
          id: nextId(),
          sourceId,
          target,
          start: leaf.rawStart,
          end: leaf.rawEnd,
          category: 'identifier',
          severity: 'mask',
          reason: fhirReason!,
          matchValue: leaf.decodedValue,
          lookupKey: leaf.decodedValue,
          labelPrefix: fhirLabel,
          userDefined: false,
          jsonInfo: wholeJsonInfo,
        });
      }
    }

    // 2d. A `name` beside an email, a phone or a birth date in the same object is a person's
    if (normKey === 'name' && leaf.type === 'string' && /^\p{L}[\p{L}\p{M} .,'’-]{1,63}$/u.test(leaf.decodedValue) &&
        hasPersonalSibling(parsed.leaves, index)) {
      findings.push({
        id: nextId(), sourceId, target, start: leaf.rawStart, end: leaf.rawEnd, category: 'identifier', severity: 'mask',
        reason: 'Name beside contact details detected', matchValue: leaf.decodedValue, lookupKey: leaf.decodedValue,
        labelPrefix: 'NAME', userDefined: false, jsonInfo: wholeJsonInfo,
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

    if (/^(?:gps|geo|home|user|current|start|end|origin|pickup|dropoff)?(?:lat|lng|lon|latitude|longitude)$/.test(normKey) &&
        /^-?\d{1,3}\.\d{3,}$/.test(leaf.decodedValue)) {
      findings.push({
        id: nextId(), sourceId, target, start: leaf.rawStart, end: leaf.rawEnd, category: 'identifier', severity: 'mask',
        reason: 'Coordinate detected', matchValue: leaf.decodedValue, lookupKey: leaf.decodedValue,
        labelPrefix: 'LOCATION', userDefined: false, jsonInfo: wholeJsonInfo,
      });
    }

    // Rules for running text also need the key: {"licensePlate": "CK 471 ZT"}
    if (leaf.keyName !== undefined && leaf.keyName.length <= 40 && leaf.decodedValue.length <= 160 && PHRASE_KEY_RE.test(leaf.keyName)) {
      const label = `${leaf.keyName.replace(/(?<=\p{Ll})(?=\p{Lu})|[_-]+/gu, ' ').toLowerCase()}: `;
      const matches: TextSpanMatch[] = [];
      scanPhrases(label + leaf.decodedValue, matches);
      for (const m of matches) {
        if (m.start < label.length) continue;
        findings.push(makeRawFindingFromJsonLeaf(nextId(), sourceId, target, leaf, {
          ...m, start: m.start - label.length, end: m.end - label.length,
        }));
      }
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
        // "version": "23.0.0.9" has the shape of an IP address.
        if (match.category === 'ip_address' && normKey.endsWith('version')) continue;
        findings.push(makeRawFindingFromJsonLeaf(nextId(), sourceId, target, leaf, match));
      }
    }
  }
  return findings;
}
