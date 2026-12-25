import { stripAnsiForScan } from '../cleanup.ts';
import { createSource } from '../input.ts';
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
  scanGlobalNationalIds,
  scanIbans,
  scanIdentifiers,
  scanNinos,
  scanPhoneNumbers,
  scanSalutationNames,
  scanColonBytes,
  scanSins,
  scanSsns,
  scanStreetAddresses,
  scanUserDirs,
} from './identifiers.ts';
import { scanMlCandidates } from './ml/index.ts';
import { widenToWholeValues } from './ml/whole-values.ts';
import { detectJsonFindings, makeRawFindingFromJsonLeaf, scanEmbeddedJsonFields } from './json.ts';
import { scanEmails, scanEncodedEmails, scanHostnames, scanIps } from './network.ts';
import {
  buildCustomFieldMap,
  getSensitiveKeyPrefix,
  isSensitiveJsonKey,
  scanCustomLiterals,
  sensitiveAssignmentKey,
} from './rules.ts';
import {
  NON_SECRET_KV_LITERALS,
  PLACEHOLDER_TOKEN_RE,
  isPlaceholderValue,
  normalizeFieldKey,
  normalizeLookupKey,
  type SearchRegion,
  type TextSpanMatch,
} from './shared.ts';
import {
  scanDatabaseSecrets,
  scanEmailDisplayNames,
  scanHl7Segments,
  scanMultipartFields,
  scanPgpass,
  scanPhpVarDump,
  scanSwiftMt103,
  scanTabularSecrets,
  scanTracebackLocals,
  scanXmlPiiTags,
  scanYamlStructures,
} from './structured.ts';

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
  scanMultipartFields(text, customFieldMap, matches);
  scanPhpVarDump(text, customFieldMap, matches);
  scanYamlStructures(text, customFieldMap, matches);
  scanDatabaseSecrets(text, customFieldMap, matches);
  scanTabularSecrets(text, customFieldMap, matches);
  scanPgpass(text, matches);
  scanTracebackLocals(text, customFieldMap, matches);
  scanHl7Segments(text, matches);
  scanXmlPiiTags(text, matches);
  scanSwiftMt103(text, matches);
  scanEmailDisplayNames(text, matches);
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
  scanIbans(text, matches);
  scanNinos(text, matches);
  scanGlobalNationalIds(text, matches);
  scanSsns(text, matches);
  scanSins(text, matches);
  scanStreetAddresses(text, matches);
  scanSalutationNames(text, matches);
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
      scanText: (decoded) => {
        const inner = runTextDetectors(decoded, rules, customFieldMap);
        if (decoded.includes('"') && decoded.includes(':')) scanEmbeddedJsonFields(decoded, inner);
        return inner;
      },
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
  options: { experimentalMl?: boolean; _decodeDepth?: number } = {},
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
  const encodedResult =
    (options._decodeDepth ?? 0) === 0
      ? scanEncodedPayloads(regions, findings, rules, options.experimentalMl)
      : { findings: [], benignSkips: [] };
  const existing = encodedResult.findings.length > 0 ? findings.concat(encodedResult.findings) : findings;
  const modelFindings =
    options.experimentalMl === false
      ? []
      : widenToWholeValues(scanMlCandidates(regions, existing, encodedResult.benignSkips), regions);
  askAboutUnsureModelFindings(modelFindings, sources);
  const all = existing.concat(modelFindings, findModelValueCopies(modelFindings, regions));
  if (plainTexts.size === 0) return all;
  return all.map((finding) => {
    const plain = finding.target === 'content' ? plainTexts.get(finding.sourceId) : undefined;
    return plain ? { ...finding, ...plain.toOriginal(finding.start, finding.end) } : finding;
  });
}

const BASE64_JSON_RE =
  /(?<![A-Za-z0-9+/_-])((?:eyJ|W3s)[A-Za-z0-9+/_-]{13,2048}(?:\r?\n[A-Za-z0-9+/_-]{1,200}){0,32}(?:=|%3[Dd]){0,2})(?![A-Za-z0-9+/_-])/g;
const BASE64_PEM_RE =
  /(?<![A-Za-z0-9+/_-])(LS0tLS1CRUdJTi[A-Za-z0-9+/_-]{24,4096}(?:\r?\n[A-Za-z0-9+/_-]{1,200}){0,64}(?:=|%3[Dd]){0,2})(?![A-Za-z0-9+/_-])/g;
const BASE64_DSN_RE =
  /(?<![A-Za-z0-9+/_-])((?:cG9zdGdyZX|bXlzcWw6Ly8|bW9uZ29kY|cmVkaXM6Ly8|YW1xcDovLw|aHR0cHM6Ly8|aHR0cDovLw)[A-Za-z0-9+/_-]{16,512}(?:\r?\n[A-Za-z0-9+/_-]{1,200}){0,16}(?:=|%3[Dd]){0,2})(?![A-Za-z0-9+/_-])/g;
const ENCODED_KV_RE =
  /(?:%(?:25){0,2}(?:3F|26)|^|[?&\s"'<>])([A-Za-z][A-Za-z0-9_.-]{1,40})(%(?:25){0,2}3D)([^&\s"'<>#]{2,256}?)(?=%(?:25){0,2}26|[&\s"'<>#]|$)/gi;
const HTML_ENTITY_JSON_RE =
  /(&quot;|&#34;|&#x0*22;|&apos;|&#39;|&#x0*27;)([A-Za-z_][A-Za-z0-9_.-]{1,63})\1\s*:\s*\1((?:(?!\1)[^\r\n]){1,512})\1/gi;
const HTML_ENTITY_ATTR_RE =
  /\bname\s*=\s*(&quot;|&#34;|&#x0*22;|&apos;|&#39;|&#x0*27;)([A-Za-z_][A-Za-z0-9_.-]{1,63})\1\s+value\s*=\s*\1((?:(?!\1)[^\r\n]){1,512})\1/gi;
const ESCAPED_EQ_KV_RE =
  /(?<![A-Za-z0-9_.-])([A-Za-z_][A-Za-z0-9_.-]{1,63})\\+(?:u003[Dd]|x3[Dd])((?:(?!\\+(?:u0026|x26))[^\s"'`&;,)]){1,256})/g;
const ESCAPED_QUOTE_JSON_RE =
  /(\\+(?:u0022|x22))([A-Za-z_][A-Za-z0-9_.-]{1,63})\1\s*:\s*\1((?:(?!\1)[^\r\n]){1,512})\1/gi;

function decodeBase64Utf8(token: string): string | null {
  try {
    const clean = token.replace(/[\r\n\s]+/g, '').replace(/%3[Dd]/g, '=');
    const std = clean.replace(/-/g, '+').replace(/_/g, '/');
    const padded = std.length % 4 === 0 ? std : std + '='.repeat(4 - (std.length % 4));
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function decodeUrlLayers(raw: string, maxLayers = 3): string {
  let cur = raw;
  for (let i = 0; i < maxLayers; i++) {
    if (!/%[0-9a-f]{2}|\+/i.test(cur)) break;
    try {
      const next = decodeURIComponent(cur.replace(/\+/g, ' '));
      if (next === cur) break;
      cur = next;
    } catch {
      break;
    }
  }
  return cur;
}

/**
 * Inspect Base64-encoded JSON/PEM blobs, nested URL-encoded query parameters (1-3 layers),
 * HTML-entity JSON (`&quot;`), and `\u003d`/`\x3d`/`\u0022` escaped assignments.
 * Also records verified-benign Base64 JSON spans so ML skips pagination cursors and health blobs.
 */
function scanEncodedPayloads(
  regions: SearchRegion[],
  existing: RawFinding[],
  rules: ReviewRules,
  experimentalMl: boolean | undefined,
): { findings: RawFinding[]; benignSkips: RawFinding[] } {
  const out: RawFinding[] = [];
  const benignSkips: RawFinding[] = [];
  let seq = 0;

  for (const region of regions) {
    const { sourceId, target, text, leaf } = region;
    const hasB64Json = text.includes('eyJ') || text.includes('W3s');
    const hasB64Pem = text.includes('LS0tLS1CRUdJTi');
    const hasB64Dsn =
      text.includes('cG9zdGdyZX') ||
      text.includes('bXlzcWw6Ly8') ||
      text.includes('bW9uZ29kY') ||
      text.includes('cmVkaXM6Ly8') ||
      text.includes('YW1xcDovLw') ||
      text.includes('aHR0cHM6Ly8') ||
      text.includes('aHR0cDovLw');
    const hasEncKv = /%(?:25){0,2}3[Dd]/.test(text);
    const hasHtmlQuot =
      text.includes('&quot;') ||
      text.includes('&apos;') ||
      text.includes('&#34;') ||
      text.includes('&#39;') ||
      text.includes('&#x22;') ||
      text.includes('&#x27;') ||
      text.includes('&#X22;') ||
      text.includes('&#X27;');
    const hasEscKv =
      text.includes('\\u003') || text.includes('\\x3') || text.includes('\\u0022') || text.includes('\\x22');
    if (!hasB64Json && !hasB64Pem && !hasB64Dsn && !hasEncKv && !hasHtmlQuot && !hasEscKv) continue;

    const emit = (match: TextSpanMatch, prefix: string, into: RawFinding[] = out): void => {
      const id = `${prefix}:${seq++}`;
      into.push(leaf ? makeRawFindingFromJsonLeaf(id, sourceId, target, leaf, match) : { ...match, id, sourceId, target });
    };

    if (hasB64Dsn) {
      BASE64_DSN_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = BASE64_DSN_RE.exec(text)) !== null) {
        const token = m[1]!;
        const decoded = decodeBase64Utf8(token);
        if (!decoded || !decoded.includes('://') || !decoded.includes('@')) continue;
        const innerCreds: TextSpanMatch[] = [];
        scanUrlCredentials(decoded, innerCreds);
        if (innerCreds.length === 0) continue;
        emit(
          {
            start: m.index,
            end: m.index + token.length,
            category: 'credential',
            severity: 'mask',
            reason: 'Base64-encoded connection string with credentials detected',
            matchValue: token,
            lookupKey: normalizeLookupKey('credential', token),
            labelPrefix: 'CREDENTIAL',
            userDefined: false,
          },
          'enc-dsn',
        );
      }
    }

    if (hasB64Pem) {
      BASE64_PEM_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = BASE64_PEM_RE.exec(text)) !== null) {
        const token = m[1]!;
        const decoded = decodeBase64Utf8(token);
        if (!decoded || !decoded.includes('PRIVATE KEY')) continue;
        emit(
          {
            start: m.index,
            end: m.index + token.length,
            category: 'private_key',
            severity: 'mask',
            reason: 'Base64-encoded private key block detected',
            matchValue: token,
            lookupKey: normalizeLookupKey('private_key', token),
            labelPrefix: 'PRIVATE_KEY',
            userDefined: false,
          },
          'enc-pem',
        );
      }
    }

    if (hasB64Json) {
      BASE64_JSON_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = BASE64_JSON_RE.exec(text)) !== null) {
        const token = m[1]!;
        const start = m.index;
        const end = start + token.length;
        // Skip dot-separated JWTs (already handled by scanApiKeys) or already-covered spans.
        if (text.charCodeAt(end) === 46 /* . */ || text.charCodeAt(start - 1) === 46) continue;
        if (
          existing.some(
            (f) =>
              f.sourceId === sourceId &&
              f.target === target &&
              f.jsonInfo?.rawStart === leaf?.rawStart &&
              (f.jsonInfo?.innerStart ?? f.start) < end &&
              (f.jsonInfo?.innerEnd ?? f.end) > start,
          )
        ) {
          continue;
        }
        const decoded = decodeBase64Utf8(token);
        if (!decoded) continue;
        const trimmed = decoded.trimStart();
        if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
        const innerSource = createSource({ id: '__b64__', name: 'payload.json', content: decoded, origin: 'paste' });
        if (!innerSource.jsonValid) continue;
        const innerFindings = detectAllFindings([innerSource], rules, {
          experimentalMl,
          _decodeDepth: 1,
        }).filter((f) => f.target === 'content' && !f.needsReview);
        if (innerFindings.length === 0) {
          // Verified benign JSON payload (e.g. pagination cursor or health status): skip in ML.
          emit(
            {
              start,
              end,
              category: 'possible_credential',
              severity: 'suggest',
              reason: 'Verified benign Base64 JSON',
              matchValue: token,
              lookupKey: token,
              labelPrefix: 'PAYLOAD',
              userDefined: false,
            },
            'benign-b64',
            benignSkips,
          );
          continue;
        }

        emit(
          {
            start,
            end,
            category: 'possible_credential',
            severity: 'mask',
            reason: 'Base64-encoded JSON containing sensitive data detected',
            matchValue: token,
            lookupKey: token,
            labelPrefix: 'PAYLOAD',
            userDefined: false,
          },
          'enc-b64',
        );
      }
    }

    if (hasEncKv) {
      ENCODED_KV_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = ENCODED_KV_RE.exec(text)) !== null) {
        const key = m[1]!;
        const rawVal = m[3]!;
        const decodedVal = decodeUrlLayers(rawVal, 3);
        if (!decodedVal || (decodedVal === rawVal && !/[A-Za-z0-9]/.test(decodedVal))) continue;
        const start = m.index + m[0].length - rawVal.length;
        const end = start + rawVal.length;
        const probeText = `${key}=${JSON.stringify(decodedVal)}`;
        const innerSource = createSource({ id: '__enckv__', name: 'query.log', content: probeText, origin: 'paste' });
        const innerFindings = detectAllFindings([innerSource], rules, {
          experimentalMl,
          _decodeDepth: 1,
        }).filter((f) => f.target === 'content' && !f.needsReview);
        if (innerFindings.length === 0) continue;

        const first = innerFindings[0]!;
        emit(
          {
            start,
            end,
            category: first.category,
            severity: 'mask',
            reason: 'URL-encoded sensitive parameter detected',
            matchValue: rawVal,
            lookupKey: decodedVal,
            labelPrefix: first.labelPrefix,
            userDefined: false,
          },
          'enc-kv',
        );
      }
    }

    if (hasHtmlQuot) {
      for (const re of [HTML_ENTITY_JSON_RE, HTML_ENTITY_ATTR_RE]) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          const delim = m[1]!;
          const key = m[2]!;
          const val = m[3]!;
          if (!val || !isSensitiveJsonKey(key) || isPlaceholderValue(val) || NON_SECRET_KV_LITERALS.has(val.toLowerCase())) {
            continue;
          }
          const valStart = m.index + m[0].length - val.length - delim.length;
          emit(
            {
              start: valStart,
              end: valStart + val.length,
              category: 'json_secret',
              severity: 'mask',
              reason: `HTML-entity field "${key}" detected`,
              matchValue: val,
              lookupKey: normalizeLookupKey('json_secret', val),
              labelPrefix: getSensitiveKeyPrefix(key),
              userDefined: false,
            },
            'enc-html',
          );
        }
      }
    }

    if (hasEscKv) {
      ESCAPED_EQ_KV_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = ESCAPED_EQ_KV_RE.exec(text)) !== null) {
        const key = m[1]!;
        const val = m[2]!;
        const sensitive = sensitiveAssignmentKey(key, normalizeFieldKey(key));
        if (!sensitive || !val || isPlaceholderValue(val) || NON_SECRET_KV_LITERALS.has(val.toLowerCase())) continue;
        const valStart = m.index + m[0].length - val.length;
        emit(
          {
            start: valStart,
            end: valStart + val.length,
            category: 'credential',
            severity: 'mask',
            reason: `Escaped credential assignment "${key}" detected`,
            matchValue: val,
            lookupKey: normalizeLookupKey('credential', val),
            labelPrefix: getSensitiveKeyPrefix(sensitive),
            userDefined: false,
          },
          'enc-esc',
        );
      }
      ESCAPED_QUOTE_JSON_RE.lastIndex = 0;
      while ((m = ESCAPED_QUOTE_JSON_RE.exec(text)) !== null) {
        const delim = m[1]!;
        const key = m[2]!;
        const val = m[3]!;
        if (!val || !isSensitiveJsonKey(key) || isPlaceholderValue(val) || NON_SECRET_KV_LITERALS.has(val.toLowerCase())) {
          continue;
        }
        const valStart = m.index + m[0].length - val.length - delim.length;
        emit(
          {
            start: valStart,
            end: valStart + val.length,
            category: 'json_secret',
            severity: 'mask',
            reason: `Escaped JSON key "${key}" detected`,
            matchValue: val,
            lookupKey: normalizeLookupKey('json_secret', val),
            labelPrefix: getSensitiveKeyPrefix(key),
            userDefined: false,
          },
          'enc-escjson',
        );
      }
    }
  }
  return { findings: out, benignSkips };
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

  // Bound the number of prefix lengths and per-prefix buckets so pathological repeats stay O(n).
  const MAX_BUCKET_SEEDS = 32;
  const byLength = new Map<number, Map<string, RawFinding[]>>();
  for (const [value, seed] of seeds) {
    const decision = rules.valueDecisions[makeDecisionKey(seed.category, value)]
      ?? rules.categoryDecisions[seed.category];
    if (decision === 'keep') continue;
    const prefix = value.slice(0, 12);
    const index = byLength.get(prefix.length) ?? new Map<string, RawFinding[]>();
    const bucket = index.get(prefix) ?? [];
    if (bucket.length < MAX_BUCKET_SEEDS) {
      bucket.push(seed);
      index.set(prefix, bucket);
      byLength.set(prefix.length, index);
    }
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
          // Skip past non-overlapping match in the same bucket to avoid O(n^2) overlapping explosions.
          if (candidates.length > 4) start = Math.max(start, end - 1);
          break;
        }
      }
    }
  }
}
