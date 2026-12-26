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
import { ML_REASON, scanMlCandidates } from './ml/index.ts';
import { widenToWholeValues } from './ml/whole-values.ts';
import { addFullNames, alignSuggestions, findChosenCopies, SpanIndex, findCompanions, findRelatedCopies, findingRegionKey, regionKeyOf, spanOf } from './context.ts';
import { decodeBase64Utf8, decodeEscapedLiteralWithMap, mapSpan, type MappedDecode } from './decoding.ts';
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
import { isServerName, scanDeviceNames } from './hosts.ts';
import { withoutOrderIds } from './order-ids.ts';
import { scanPhrases, scanPipeTables } from './phrases.ts';
import { isCommonWord } from './word-lists.ts';
import { isDirectoryGroup, scanProse } from './prose.ts';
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

import { MAX_VIEW_DEPTH, findOpaqueTokens, findTextViews, type TextView } from './views.ts';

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
  scanProse(text, matches);
  scanDeviceNames(text, matches);
  scanPhrases(text, matches);
  scanPipeTables(text, matches);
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
  return { findings: withoutOrderIds(all, regions), regions };
}

/** `UPDATE users SET` looks like a field `users` with a value, `Mr` like the start of a name, and `server: envoy` like a host. */
const NOT_A_VALUE_RE = /^(?:b?['"])?(?:GET|POST|PUT|PATCH|HEAD|overlay2?|Array|His|Her|Their|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|Mrs?|Ms|Dr|pg|mysql2?|sqlite3?|psycopg2?|generic|W3SVC\d*|docker-registry|envoy|nginx|apache|cloudflare|gunicorn|uvicorn|caddy|haproxy|SET|WHERE|FROM|VALUES|INTO|SELECT|UPDATE|INSERT|DELETE|JOIN|ORDER|GROUP|LIMIT|RETURNING|asc|desc)$/;

interface DetectOptions {
  experimentalMl?: boolean;
  /** Gets what the model would read, so that training sees the same text and rule finds as the app */
  _onModelInput?: (regions: SearchRegion[], existing: RawFinding[]) => void;
  /** Layers of encoding around this text */
  _decodeDepth?: number;
  /** Collects what was found inside encoded parts, at every depth */
  _decoded?: RawFinding[];
  /** What was found in each decoded blob. The same blob is visible in every layer around it. */
  _blobs?: Map<string, RawFinding[]>;
}

/** Findings that would be masked inside a decoded blob. */
function detectInBlob(content: string, name: string, rules: ReviewRules, options: DetectOptions): RawFinding[] {
  const cached = options._blobs?.get(content);
  if (cached) return cached;
  const source = createSource({ id: '__blob__', name, content, origin: 'paste' });
  const findings = detectAllFindings([source], rules, options).filter((f) => f.target === 'content' && !f.needsReview);
  options._blobs?.set(content, findings);
  options._decoded?.push(...findings);
  return findings;
}

export function detectAllFindings(
  sources: SourceItem[],
  rules: ReviewRules,
  options: DetectOptions = {},
): RawFinding[] {
  const depth = options._decodeDepth ?? 0;
  const decoded = options._decoded ?? [];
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
  const nested: DetectOptions = { ...options, _onModelInput: undefined, _decodeDepth: depth + 1, _decoded: decoded, _blobs: options._blobs ?? new Map() };
  const encodedResult =
    depth < MAX_VIEW_DEPTH
      ? scanEncodedPayloads(regions, findings, rules, nested)
      : { findings: [], benignSkips: [] };
  const existing = encodedResult.findings.length > 0 ? findings.concat(encodedResult.findings) : findings;
  options._onModelInput?.(regions, existing.concat(encodedResult.benignSkips));
  const regionsByKey = new Map(regions.map((r) => [regionKeyOf(r), r]));
  const notLogs = codeSources(sources);
  const isPlace = placesInTables(regionsByKey);
  const modelFindings =
    options.experimentalMl === false
      ? []
      : widenToWholeValues(scanMlCandidates(regions, existing, encodedResult.benignSkips, (id) => !notLogs.has(id)), regions)
          .filter((f) => !NOT_A_VALUE_RE.test(f.matchValue) && !isOrdinaryWords(f, regionsByKey) && !(f.labelPrefix === 'HOST' && isServerName(f.matchValue)) && !(f.labelPrefix === 'NAME' && /^[A-Za-z]+-\d+$/.test(f.matchValue)) && !isMeasurement(f, regionsByKey) && !isPlace(f) &&
            !isDirectoryGroup(regionsByKey.get(findingRegionKey(f))?.text ?? '', spanOf(f).start));
  askAboutUnsureModelFindings(modelFindings, notLogs);
  const modelCopies = findModelValueCopies(modelFindings, regions);
  let all = addFullNames(existing.concat(withoutOrderIds(modelFindings.concat(modelCopies), regions)), regions);
  if (depth < MAX_VIEW_DEPTH) all = addViewFindings(regions, plainSources, all, rules, nested);
  all = all.concat(findCompanions(all, regions));
  if (depth === 0) {
    all = all.concat(findRelatedCopies(decoded, all, regions, rules));
    all = alignSuggestions(all, rules);
    all = all.concat(findChosenCopies(all, regions, rules));
  }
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
  options: DetectOptions,
): { findings: RawFinding[]; benignSkips: RawFinding[] } {
  const out: RawFinding[] = [];
  const benignSkips: RawFinding[] = [];
  let known: SpanIndex | undefined;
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
    const opaque = findOpaqueTokens(text);
    if (opaque.length === 0 && !hasB64Json && !hasB64Pem && !hasB64Dsn && !hasEncKv && !hasHtmlQuot && !hasEscKv) continue;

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
          (known ??= new SpanIndex(existing)).overlaps(regionKeyOf(region), start, end)
        ) {
          continue;
        }
        const decoded = decodeBase64Utf8(token);
        if (!decoded) continue;
        const trimmed = decoded.trimStart();
        if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
        const innerSource = createSource({ id: '__b64__', name: 'payload.json', content: decoded, origin: 'paste' });
        if (!innerSource.jsonValid) continue;
        const innerFindings = detectInBlob(decoded, 'payload.json', rules, options);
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

    for (const token of opaque) {
      const { start, end } = token;
      // Look inside a token that is already masked too, to find plain copies of what it holds.
      const innerFindings = detectInBlob(token.decoded, 'payload.log', rules, options);
      if (token.jwt || (known ??= new SpanIndex(existing)).contains(regionKeyOf(region), start, end)) continue;
      const value = text.slice(start, end);
      const benign = innerFindings.length === 0;
      emit(
        {
          start,
          end,
          category: 'possible_credential',
          severity: benign ? 'suggest' : 'mask',
          reason: benign ? 'Encoded text without sensitive data' : 'Encoded text containing sensitive data detected',
          matchValue: value,
          lookupKey: value,
          labelPrefix: 'PAYLOAD',
          userDefined: false,
        },
        'enc-opaque',
        benign ? benignSkips : out,
      );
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
          experimentalMl: options.experimentalMl,
          _decodeDepth: MAX_VIEW_DEPTH,
        }).filter((f) => f.target === 'content' && !f.needsReview);
        if (innerFindings.length === 0) continue;

        const first = innerFindings[0]!;
        // A value with a structure of its own is searched as a decoded view.
        const probeStart = key.length + 2;
        if (/[{&=\n]/.test(decodedVal) && (first.start > probeStart || first.end < probeText.length - 1)) continue;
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

const ENCODED_SYNTAX_RE = /%(?:25)*(?:2[26F]|3[ABDF]|7[BD])|\\["'nrt\\]|&(?:\w+|#\w+);|^b'/i;

/** The last view that starts before `position`. The views are in text order and do not overlap. */
function viewAt(views: TextView[], position: number): TextView | undefined {
  let lo = 0;
  let hi = views.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (views[mid]!.rawOffsets[0]! < position) lo = mid + 1;
    else hi = mid;
  }
  return views[lo - 1];
}

/** Whether a position is inside an encoded character, such as after the `%` of `%3D`. */
function splitsCharacter({ rawOffsets }: TextView, position: number): boolean {
  if (position < rawOffsets[0]!) return false;
  let lo = 0;
  let hi = rawOffsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rawOffsets[mid]! < position) lo = mid + 1;
    else hi = mid;
  }
  return rawOffsets[lo] !== position;
}

/** The span of a finding in the text of its own source. */
function sourceSpan(f: RawFinding, text: string, literals: Map<number, MappedDecode>) {
  const info = f.jsonInfo;
  if (!info) return { start: f.start, end: f.end };
  if (info.valueType !== 'string') return { start: info.rawStart, end: info.rawEnd };
  const whole = { start: info.rawStart + 1, end: info.rawEnd - 1 };
  if (info.innerStart === undefined || info.innerEnd === undefined) return whole;
  let literal = literals.get(info.rawStart);
  if (!literal) literals.set(info.rawStart, (literal = decodeEscapedLiteralWithMap(text, whole.start, whole.end)));
  return mapSpan(literal, info.innerStart, info.innerEnd);
}

/**
 * Run all detectors on the decoded parts of each region and map the finds back.
 */
function addViewFindings(
  regions: SearchRegion[],
  sources: SourceItem[],
  existing: RawFinding[],
  rules: ReviewRules,
  options: DetectOptions,
): RawFinding[] {
  const formats = new Map(sources.map((s) => [s.id, s]));
  const views = new Map<string, { region: SearchRegion; view: TextView; literals: Map<number, MappedDecode> }>();
  const viewSources: SourceItem[] = [];
  for (const region of regions) {
    if (region.target !== 'content' || (region.leaf && region.leaf.type !== 'string')) continue;
    for (const view of findTextViews(region.text)) {
      const id = `view${views.size}`;
      views.set(id, { region, view, literals: new Map() });
      viewSources.push({
        id, name: '', content: view.decoded, jsonValid: view.jsonValid, excluded: false, origin: 'paste',
        invalidJsonNotice: false,
        format: formats.get(region.sourceId)?.format ?? 'log',
      });
    }
  }
  if (viewSources.length === 0) return existing;

  const added: RawFinding[] = [];
  /** Finds that end at a decoded line break, by start position */
  const lineEnds = new Map<string, number>();
  for (const f of detectAllFindings(viewSources, rules, options)) {
    const { region, view, literals } = views.get(f.sourceId)!;
    const inner = sourceSpan(f, view.decoded, literals);
    const span = inner && mapSpan(view, inner.start, inner.end);
    if (!span) continue;
    // A soft line break is not part of the value before it.
    span.end -= /=\r?\n$/.exec(region.text.slice(span.start, span.end))?.[0].length ?? 0;
    if (!f.needsReview && !view.verbatim) options._decoded?.push(f);
    const isJsonNumber = f.jsonInfo !== undefined && f.jsonInfo.valueType !== 'string';
    const quoteReplacement = (view.verbatim && !region.leaf && (isJsonNumber || f.quoteReplacement)) || undefined;
    if (!f.needsReview && /^(?:[\r\n]|\\+[rn])/.test(view.decoded.slice(inner.end, inner.end + 9))) {
      lineEnds.set(`${regionKeyOf(region)}\0${span.start}`, span.end);
    }
    const { sourceId, target, leaf } = region;
    const id = `${sourceId}:view:${added.length}`;
    const match: TextSpanMatch = {
      ...span, quoteReplacement, category: f.category, severity: f.severity, reason: f.reason,
      matchValue: f.matchValue, lookupKey: f.lookupKey, labelPrefix: f.labelPrefix,
      userDefined: f.userDefined, needsReview: f.needsReview,
    };
    added.push(leaf ? makeRawFindingFromJsonLeaf(id, sourceId, target, leaf, match) : { ...match, id, sourceId, target });
  }
  const encoded = new Map<string, TextView[]>();
  for (const { region, view } of views.values()) {
    if (view.verbatim) continue;
    const key = regionKeyOf(region);
    const list = encoded.get(key);
    if (list) list.push(view);
    else encoded.set(key, [view]);
  }
  for (const list of encoded.values()) list.sort((a, b) => a.rawOffsets[0]! - b.rawOffsets[0]!);

  const newSpans = new SpanIndex(added);
  const isMisread = (f: RawFinding): boolean => {
    if (f.userDefined) return false;
    const key = findingRegionKey(f);
    const { start, end } = spanOf(f);
    // Pieces of the encoding, such as `3Fstate%3Dok`, are not values. The decoded text was also searched.
    const viewsHere = encoded.get(key);
    if (viewsHere) {
      const view = viewAt(viewsHere, end);
      if (view && view.rawOffsets[view.decoded.length]! > start) {
        if (splitsCharacter(view, start)) return true;
        const isModel = f.reason === ML_REASON;
        if (isModel && ENCODED_SYNTAX_RE.test(f.matchValue)) return true;
        // The model reads the decoded text better, unless the name of the field is outside it.
        if (isModel && !view.quoted && start >= view.rawOffsets[0]! && !newSpans.overlaps(key, start, end)) return true;
      }
    }
    // An unquoted value in the encoded text does not end at an encoded line break.
    return end > (lineEnds.get(`${key}\0${start}`) ?? Infinity);
  };
  const kept = existing.filter((f) => !isMisread(f));
  // Of two finds, keep the one that covers more. Each index holds only finds that stay.
  const known = new SpanIndex(kept.filter((f) => !f.needsReview));
  const isKnown = (f: RawFinding): boolean => {
    const { start, end } = spanOf(f);
    return !f.userDefined && !f.quoteReplacement && known.contains(findingRegionKey(f), start, end);
  };
  const newFinds = added.filter((f) => !isKnown(f));
  const wider = new SpanIndex(newFinds.filter((f) => !f.needsReview));
  return kept
    .filter((f) => {
      const { start, end } = spanOf(f);
      return f.userDefined || !wider.contains(findingRegionKey(f), start, end);
    })
    .concat(newFinds);
}

/** Words such as `Refund` that the model took for a name or a value, without a field beside them */
function isOrdinaryWords(f: RawFinding, regions: Map<string, SearchRegion>): boolean {
  const { labelPrefix: label, matchValue: value } = f;
  // A country or a language, such as `DK`
  if (label === 'VALUE' && /^[A-Z]{2}$/.test(value)) return true;
  if (/^\d{1,3}$/.test(value)) return !/^(?:CVV|PIN|OTP|CODE|SECRET|PASSWORD|POSTAL)$/.test(label);
  if (label === 'ADDRESS') return /^0x[0-9a-f]+$/i.test(value);
  if (label === 'MEMBER') return /^(?:19|20)\d\d$/.test(value);
  if (!/^(?:VALUE|NAME|USER|ACCOUNT|POLICY|CUSTOMER|CLIENT|PATIENT)$/.test(label) || !/^\p{L}+(?:[ -]\p{L}+)*$/u.test(value)) return false;
  const words = value.split(/[ -]|(?<=\p{Ll})(?=\p{Lu})/u);
  if (!words.every(isCommonWord)) return false;
  if (label === 'VALUE' || label === 'POLICY' || /-(?:team|group|service|squad)$/i.test(value)) return true;
  if (f.jsonInfo) return words.length > 1 && /^name$/i.test(f.jsonInfo.keyName ?? '');
  const { start } = spanOf(f);
  const before = (regions.get(findingRegionKey(f))?.text ?? '').slice(Math.max(0, start - 40), start);
  // `user whatever not found` names an account, but `user root` is on every machine.
  if (/\buser(?:name)? \\*["'<]?$/i.test(before)) return /^(?:root|admin|administrator|postgres|guest|nobody|system|daemon|mysql|oracle|anonymous|default)$/i.test(value);
  return !/[:=>"'][ \t]*$/.test(before);
}

/** A number in a list of measurements, such as `rows_scanned,999001112` */
const MEASURE_LEFT_RE = /(?:^|[\s,;"'{_])(?:rows|bytes|count|total|scanned|size|duration|elapsed|latency|uptime|offset|length|ms|ns|us)["']?[\t ]*[,;:=\t][\t ]*$/i;

function isMeasurement(f: RawFinding, regions: Map<string, SearchRegion>): boolean {
  if (!/^\d+$/.test(f.matchValue)) return false;
  if (f.jsonInfo?.keyName && MEASURE_LEFT_RE.test(`${f.jsonInfo.keyName}:`)) return true;
  const { start } = spanOf(f);
  const text = regions.get(findingRegionKey(f))?.text ?? '';
  const before = text.slice(Math.max(0, start - 40), start);
  return MEASURE_LEFT_RE.test(before) || /\b(?:batch|build|job|step) #?$/i.test(before);
}

/**
 * A city in a table about places, such as `city,population,area`.
 * In a table that also describes people, the rules have already hidden the column.
 */
function placesInTables(regions: Map<string, SearchRegion>) {
  // The finds of one region come in order, so each line is read about once.
  const last = new Map<string, { line: number; header: string[] }>();
  const cellsOf = (line: string) => line.split(/[,;\t]/);
  return (f: RawFinding): boolean => {
    if (f.jsonInfo || !/^\p{L}/u.test(f.matchValue)) return false;
    const key = findingRegionKey(f);
    const text = regions.get(key)?.text ?? '';
    const { start } = spanOf(f);
    const line = text.lastIndexOf('\n', start - 1) + 1;
    const column = cellsOf(text.slice(line, start)).length - 1;
    const width = cellsOf(text.slice(line, (text.indexOf('\n', start) + 1 || text.length + 1) - 1)).length;
    if (width < 2) return false;
    let header: string[] = [];
    const known = last.get(key);
    for (let at = line; ; ) {
      if (known?.line === at && known.header.length === width) { header = known.header; break; }
      if (at === 0) break;
      const previous = at === 1 ? 0 : text.lastIndexOf('\n', at - 2) + 1;
      const cells = cellsOf(text.slice(previous, at - 1));
      if (cells.length !== width) break;
      header = cells;
      at = previous;
    }
    if (header.length > 0) last.set(key, { line, header });
    return /^["']?(?:city|town|country|region|province|state)["']?$/i.test(header[column]?.trim() ?? '');
  };
}

/** Code and settings beside a sensitive name: `password = await prompt()`, `PASSWORD_ENABLED=yes` */
const PLAIN_WORD_RE = /^(?:async|await|function|new|return|typeof|yield|yes|no|on|off|enabled|disabled)$/i;

/** Config and structured data extensions that are NOT source code, so ML auto-masks them. */
const DATA_CONFIG_EXT_RE = /\.(?:ya?ml|toml|xml|properties|ini|conf|cfg|env)$/i;

const codeSources = (sources: SourceItem[]): Set<string> =>
  new Set(
    sources
      .filter((s) => (s.format === 'code' || s.format === 'markdown') && !DATA_CONFIG_EXT_RE.test(s.name))
      .map((s) => s.id),
  );

/**
 * The model learned from logs. In code and Markdown it often flags ordinary names, such as
 * `text.slice`, and a mask there would break the code. Ask first, unless the same value is
 * masked elsewhere. Structured data/config files (YAML, TOML, XML, properties) stay auto-masked.
 */
function askAboutUnsureModelFindings(modelFindings: RawFinding[], notLogs: Set<string>): void {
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
  const found = new Set(modelFindings.filter((f) => !f.needsReview).map(location));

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
