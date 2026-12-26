import { describe, expect, it } from 'vitest';
import {
  createPaymentExampleSources,
  createSource,
  decodeUtf8File,
  detectSensitiveFilenameWarning,
  isLikelyBinaryBytes,
  stripToBasename,
} from '../../src/core/input.ts';
import { computeSafeMarkdownFence, recheckFinalOutput } from '../../src/core/output.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import {
  createEmptyReplacementMap,
  createEmptyReviewRules,
  makeDecisionKey,
} from '../../src/core/review.ts';

describe('pipeline: payment example acceptance test', () => {
  it('produces exact Markdown output with consistent labels across sections and stable reorder', () => {
    const [serviceLog, apiResponse] = createPaymentExampleSources();
    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('identifier', 'CUST-8841')] = 'mask';

    const cleanup = { ...createDefaultCleanupOptions(), collapseRepeats: true };

    const result = runPipeline({
      revision: 1,
      sources: [serviceLog!, apiResponse!],
      rules,
      cleanup,
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    const expected = [
      '## Service log',
      '```text',
      'INFO retry customer=CUSTOMER_1 email=EMAIL_1  [2 occurrences]',
      'ERROR customer=CUSTOMER_1 payment timeout',
      '```',
      '',
      '## API response',
      '```json',
      '{"customerId":"CUSTOMER_1","email":"EMAIL_1","payment":{"result":"timeout"}}',
      '```',
    ].join('\n');

    expect(result.outputText).toBe(expected);
    expect(result.summary.totalRepeatedLinesCollapsed).toBe(1);
    expect(result.summary.unresolvedCount).toBe(0);

    // Reordering sections preserves exact labels from session map
    const reordered = runPipeline({
      revision: 2,
      sources: [apiResponse!, serviceLog!],
      rules,
      cleanup,
      outputFormat: 'markdown',
      replacementMap: result.replacementMap,
    });

    const expectedReordered = [
      '## API response',
      '```json',
      '{"customerId":"CUSTOMER_1","email":"EMAIL_1","payment":{"result":"timeout"}}',
      '```',
      '',
      '## Service log',
      '```text',
      'INFO retry customer=CUSTOMER_1 email=EMAIL_1  [2 occurrences]',
      'ERROR customer=CUSTOMER_1 payment timeout',
      '```',
    ].join('\n');

    expect(reordered.outputText).toBe(expectedReordered);
  });
});

describe('pipeline: preservation, cleanup, and transformations', () => {
  it('copies an unchanged single input byte-for-byte including whitespace and CRLF', () => {
    const raw = '  hello world  \r\n\tindented line\r\n\r\ntrailing spaces   ';
    const src = createSource({ name: 'note.txt', content: raw, origin: 'paste' });

    const result = runPipeline({
      revision: 1,
      sources: [src],
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe(raw);
  });

  it('strips ANSI escape sequences without executing commands and translates spans accurately', () => {
    const content = '\x1b[32mINFO\x1b[0m email=\x1b[1;31mmaya@example.com\x1b[0m\n';
    const src = createSource({ name: 'ansi.log', content, origin: 'paste' });

    const result = runPipeline({
      revision: 1,
      sources: [src],
      rules: createEmptyReviewRules(),
      cleanup: { ...createDefaultCleanupOptions(), stripAnsi: true },
      outputFormat: 'plain',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe('INFO email=EMAIL_1\n');
    expect(result.outputText).not.toContain('\x1b');
    expect(result.summary.totalReplacements).toBe(1);
  });

  it('filters debug lines and strips timestamps with affected-line tracking', () => {
    const content = [
      '2026-12-19T21:55:00Z DEBUG verbose trace',
      '2026-12-19T21:55:01Z INFO order started',
      '2026-12-19T21:55:02Z ERROR timeout occurred',
    ].join('\n');
    const src = createSource({ name: 'app.log', content, origin: 'paste' });

    const result = runPipeline({
      revision: 1,
      sources: [src],
      rules: createEmptyReviewRules(),
      cleanup: {
        ...createDefaultCleanupOptions(),
        filterDebugLines: true,
        stripTimestamps: true,
      },
      outputFormat: 'plain',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe('INFO order started\nERROR timeout occurred');
    const affected = result.sourceResults[0]!.affectedLines;
    expect(affected.some((a) => a.reason === 'debug_filtered')).toBe(true);
    expect(affected.some((a) => a.reason === 'timestamp_stripped')).toBe(true);
  });

  it('collapses repeats pre-masking: merges ANSI/timestamp-only diffs, keeps distinct errors/unstripped timestamps separate', () => {
    const content = [
      '\x1b[32mINFO\x1b[0m retry email=maya@example.com',
      'INFO retry email=maya@example.com',
      'INFO retry email=bob@example.com',
      'ERROR timeout A',
      'ERROR timeout B',
    ].join('\n');
    const src = createSource({ name: 'rep.log', content, origin: 'paste' });

    const result = runPipeline({
      revision: 1,
      sources: [src],
      rules: createEmptyReviewRules(),
      cleanup: { ...createDefaultCleanupOptions(), stripAnsi: true, collapseRepeats: true },
      outputFormat: 'plain',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe([
      'INFO retry email=EMAIL_1  [2 occurrences]',
      'INFO retry email=EMAIL_2',
      'ERROR timeout A',
      'ERROR timeout B',
    ].join('\n'));
  });

  it('replaces JSON escaped strings cleanly and keeps JSON valid', () => {
    const raw = '{"email":"maya\\u0040example.com","msg":"hi"}';
    const src = createSource({ name: 'escaped.json', content: raw, origin: 'paste' });

    const result = runPipeline({
      revision: 1,
      sources: [src],
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe('{"email":"EMAIL_1","msg":"hi"}');
    expect(() => JSON.parse(result.outputText)).not.toThrow();
  });

  it('quotes masked JSON numbers and booleans and tracks jsonTypeChanges', () => {
    const raw = '{"pin":1234,"secretFlag":true}';
    const rules = createEmptyReviewRules();
    rules.customFields.push({ id: 'cf1', fieldName: 'secretFlag', labelPrefix: 'FLAG' });
    const src = createSource({ name: 'types.json', content: raw, origin: 'paste' });

    const result = runPipeline({
      revision: 1,
      sources: [src],
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe('{"pin":"PIN_1","secretFlag":"FLAG_1"}');
    expect(() => JSON.parse(result.outputText)).not.toThrow();
    expect(result.summary.totalJsonTypeChanges).toBe(2);
  });

  it('marks invalid JSON as plain text fallback with invalidJsonNotice', () => {
    const src = createSource({ name: 'bad.json', content: '{"a": 1,}', origin: 'file' });
    expect(src.format).toBe('text');
    expect(src.jsonValid).toBe(false);
    expect(src.invalidJsonNotice).toBe(true);
  });
});

describe('output: fences, plain text, basenames, binary rejection, and recheck', () => {
  it('computes dynamic Markdown fences longer than any fence inside content', () => {
    expect(computeSafeMarkdownFence('plain text')).toBe('```');
    expect(computeSafeMarkdownFence('```js\nconsole.log(1)\n```')).toBe('````');
    expect(computeSafeMarkdownFence('````md\n```js\n````')).toBe('`````');
  });

  it('uses plain text headings without fences when outputFormat is plain', () => {
    const s1 = createSource({ name: 'a.log', content: 'hello', origin: 'paste' });
    const s2 = createSource({ name: 'b.log', content: 'world', origin: 'paste' });

    const result = runPipeline({
      revision: 1,
      sources: [s1, s2],
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'plain',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe('=== a.log ===\nhello\n\n=== b.log ===\nworld');
  });

  it('strips directory paths to basenames and masks sensitive filenames in headings', () => {
    expect(stripToBasename('/Users/alice/projects/app/service.log')).toBe('service.log');
    expect(stripToBasename('C:\\Users\\alice\\secrets\\maya@example.com.log')).toBe('maya@example.com.log');

    const s1 = createSource({
      name: '/Users/alice/logs/maya@example.com.log',
      content: 'ok',
      origin: 'file',
    });
    const s2 = createSource({ name: 'other.txt', content: 'fine', origin: 'file' });

    const result = runPipeline({
      revision: 1,
      sources: [s1, s2],
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toContain('## EMAIL_1.log');
    expect(result.outputText).not.toContain('/Users/alice');
    expect(result.outputText).not.toContain('maya@example.com');
  });

  it('masks hyphenated email filenames cleanly in multi-input Markdown headings', () => {
    const s1 = createSource({
      name: 'maya@example.com-trace.log',
      content: 'trace start',
      origin: 'file',
    });
    const s2 = createSource({ name: 'other.txt', content: 'ok', origin: 'file' });

    const result = runPipeline({
      revision: 1,
      sources: [s1, s2],
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toContain('## EMAIL_1-trace.log');
    expect(result.outputText).not.toContain('maya@example.com');
    const headingHighlight = result.outputHighlights.find((h) => h.kind === 'masked');
    expect(headingHighlight).toBeDefined();
    expect(headingHighlight?.lookupKey).toBe('maya@example.com');
    expect(headingHighlight?.replacementLabel).toBe('EMAIL_1');
    expect(result.outputText.slice(headingHighlight!.start, headingHighlight!.end)).toBe('EMAIL_1');
  });

  it('rejects binary and invalid UTF-8 bytes and warns on sensitive filenames', () => {
    const nulBytes = new Uint8Array([0x61, 0x00, 0x62]);
    expect(isLikelyBinaryBytes(nulBytes).binary).toBe(true);
    expect(decodeUtf8File(nulBytes, 'bin.dat').ok).toBe(false);

    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);
    expect(isLikelyBinaryBytes(invalidUtf8).binary).toBe(true);
    expect(decodeUtf8File(invalidUtf8, 'bad.txt').ok).toBe(false);

    const validUtf8 = new TextEncoder().encode('hello utf8 😀');
    expect(decodeUtf8File(validUtf8, 'ok.txt')).toEqual({ ok: true, text: 'hello utf8 😀' });

    expect(detectSensitiveFilenameWarning('.env')).toBeTruthy();
    expect(detectSensitiveFilenameWarning('.env.production')).toBeTruthy();
    expect(detectSensitiveFilenameWarning('server.pem')).toBeTruthy();
    expect(detectSensitiveFilenameWarning('id_rsa')).toBeTruthy();
    expect(detectSensitiveFilenameWarning('service.log')).toBeUndefined();
  });

  it('recheck ignores generated placeholders and distinguishes user-kept vs unresolved findings', () => {
    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('email', 'kept@example.com')] = 'keep';

    const src = createSource({
      name: 'test.log',
      content: 'a=masked@example.com b=kept@example.com',
      origin: 'paste',
    });

    const result = runPipeline({
      revision: 1,
      sources: [src],
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'plain',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toBe('a=EMAIL_1 b=kept@example.com');
    expect(result.recheckFindings.some((r) => r.snippet === 'EMAIL_1')).toBe(false);
    expect(result.summary.unresolvedCount).toBe(0);
    expect(result.summary.keptCount).toBe(1);
    expect(result.recheckFindings[0]?.keptByUser).toBe(true);
    expect(result.recheckFindings[0]?.snippet).toBe('kept@example.com');
  });
});

describe('pipeline: custom label renaming and suggested outputHighlights', () => {
  it('renames a masked custom literal (5002 -> PORT_1) across sources, avoids recheck flags, and stays stable on reorder', () => {
    const logSrc = createSource({
      id: 'log',
      name: 'Service log',
      content: 'INFO listening on :5002\nERROR dial tcp 127.0.0.1:5002 refused',
      origin: 'paste',
    });
    const jsonSrc = createSource({
      id: 'json',
      name: 'Service config',
      content: '{"port":"5002","upstream":"5002"}',
      origin: 'paste',
    });

    // Confirm default label is VALUE_1
    const defaultRules = createEmptyReviewRules();
    defaultRules.customLiterals.push({ id: 'cl-5002', literal: '5002', labelPrefix: 'VALUE' });
    const defaultResult = runPipeline({
      revision: 1,
      sources: [logSrc, jsonSrc],
      rules: defaultRules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });
    expect(defaultResult.outputText).toContain('INFO listening on :VALUE_1');
    expect(defaultResult.outputText).toContain('{"port":"VALUE_1","upstream":"VALUE_1"}');

    // Rename custom_literal:5002 -> PORT_1
    const renamedRules = createEmptyReviewRules();
    renamedRules.customLiterals.push({ id: 'cl-5002', literal: '5002', labelPrefix: 'VALUE' });
    renamedRules.customLabels = {
      [makeDecisionKey('custom_literal', '5002')]: 'PORT_1',
    };

    const renamed = runPipeline({
      revision: 2,
      sources: [logSrc, jsonSrc],
      rules: renamedRules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: defaultResult.replacementMap,
    });

    expect(renamed.outputText).toContain('INFO listening on :PORT_1');
    expect(renamed.outputText).toContain('ERROR dial tcp 127.0.0.1:PORT_1 refused');
    expect(renamed.outputText).toContain('{"port":"PORT_1","upstream":"PORT_1"}');
    expect(renamed.outputText).not.toContain('5002');
    expect(renamed.outputText).not.toContain('VALUE_1');
    expect(renamed.recheckFindings.some((r) => r.snippet.includes('PORT_1'))).toBe(false);
    expect(renamed.summary.totalReplacements).toBe(4);

    // Reorder sources: PORT_1 stays bound and consistent
    const reordered = runPipeline({
      revision: 3,
      sources: [jsonSrc, logSrc],
      rules: renamedRules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: renamed.replacementMap,
    });

    const expectedReordered = [
      '## Service config',
      '```json',
      '{"port":"PORT_1","upstream":"PORT_1"}',
      '```',
      '',
      '## Service log',
      '```text',
      'INFO listening on :PORT_1',
      'ERROR dial tcp 127.0.0.1:PORT_1 refused',
      '```',
    ].join('\n');
    expect(reordered.outputText).toBe(expectedReordered);
    expect(reordered.recheckFindings.some((r) => r.snippet.includes('PORT_1'))).toBe(false);
  });

  it('renames a built-in masked email via customLabels consistently across log and JSON sources', () => {
    const [serviceLog, apiResponse] = createPaymentExampleSources();
    const rules = createEmptyReviewRules();
    rules.customLabels = {
      [makeDecisionKey('email', 'maya@example.com')]: 'CUSTOMER_EMAIL',
    };

    const result = runPipeline({
      revision: 1,
      sources: [serviceLog!, apiResponse!],
      rules,
      cleanup: { ...createDefaultCleanupOptions(), collapseRepeats: true },
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText).toContain('INFO retry customer=CUSTOMER_1 email=CUSTOMER_EMAIL  [2 occurrences]');
    expect(result.outputText).toContain('{"customerId":"CUSTOMER_1","email":"CUSTOMER_EMAIL","payment":{"result":"timeout"}}');
    expect(result.outputText).not.toContain('maya@example.com');
    expect(result.outputText).not.toContain('EMAIL_1');
    expect(result.recheckFindings.some((r) => r.snippet.includes('CUSTOMER_EMAIL'))).toBe(false);
  });

  it('emits masked and suggested outputHighlights with metadata in Payment Failure example after the user keeps CUST-8841', () => {
    const [serviceLog, apiResponse] = createPaymentExampleSources();
    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('identifier', 'CUST-8841')] = 'keep';
    const result = runPipeline({
      revision: 1,
      sources: [serviceLog!, apiResponse!],
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    // maya@example.com is masked to EMAIL_1, CUST-8841 stays because the user kept it
    expect(result.outputText).not.toContain('maya@example.com');
    expect(result.outputText).toContain('EMAIL_1');
    expect(result.outputText).toContain('CUST-8841');

    const maskedHighlights = result.outputHighlights.filter((h) => h.kind === 'masked');
    expect(maskedHighlights).toHaveLength(3);
    for (const h of maskedHighlights) {
      expect(h.lookupKey).toBe('maya@example.com');
      expect(h.replacementLabel).toBe('EMAIL_1');
      expect(result.outputText.slice(h.start, h.end)).toBe('EMAIL_1');
    }

    const suggestedHighlights = result.outputHighlights.filter((h) => h.kind === 'suggested');
    expect(suggestedHighlights).toHaveLength(4);
    for (const h of suggestedHighlights) {
      expect(h.lookupKey).toBe('CUST-8841');
      expect(h.matchValue).toBe('CUST-8841');
      expect(result.outputText.slice(h.start, h.end)).toBe('CUST-8841');
    }
  });
});

describe('pipeline: overlapping masks', () => {
  it.each([
    ['{"password":"summerday"}', '{"password":"VALUE_1"}', ['summer']],
    ['password=summerday', 'password=VALUE_1', ['summer']],
    ['{"note":"xsummerdayz"}', '{"note":"xVALUE_1z"}', ['summer', 'erday']],
    ['xsummerdayz', 'xVALUE_1z', ['summer', 'erday']],
    ['xsummerdaylightz', 'xVALUE_1z', ['summer', 'erday', 'aylight']],
    ['{"password":"summ\\u0065rday"}', '{"password":"VALUE_1"}', ['summer']],
  ] as const)('protects the full range in %s', (content, expected, literals) => {
    const rules = createEmptyReviewRules();
    rules.customLiterals = literals.map(literal => ({ id: literal, literal, labelPrefix: 'VALUE' }));
    const result = runPipeline({
      revision: 1,
      sources: [createSource({ name: 'note.txt', content, origin: 'paste' })],
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'plain',
      replacementMap: createEmptyReplacementMap(),
    });
    expect(result.outputText).toBe(expected);
    expect(result.summary.unresolvedCount).toBe(0);
  });
});

describe('repeated credentials', () => {
  const source = (content: string, name = 'app.log') => createSource({ name, content, origin: 'paste' });
  const run = (sources: ReturnType<typeof source>[], rules = createEmptyReviewRules(),
    replacementMap = createEmptyReplacementMap()) => runPipeline({
      revision: 1, sources, rules, replacementMap, outputFormat: 'markdown',
      cleanup: createDefaultCleanupOptions(),
    });

  it('masks decoded copies in JSON without changing case variants or keys', () => {
    const json = String.raw`{"password":"summerday","echo":"summerday","summerday":"hi summer\u0064ay Summerday"}`;
    const result = run([source(json, 'data.json')]);
    expect(result.outputText).toContain('{"password":"PASSWORD_1","echo":"PASSWORD_1","summerday":"hi PASSWORD_1 Summerday"}');
    expect(result.summary.unresolvedCount).toBe(0);
  });

  it.each([true, false])('shares labels across content and headings, seed first = %s', (first) => {
    const seed = source('password=summerday\nsummerday');
    const echo = source('echo summerday', 'summerday.log');
    const result = run(first ? [seed, echo] : [echo, seed]);
    expect(result.outputText.match(/PASSWORD_1/g)).toHaveLength(4);
    expect(result.outputText).not.toContain('summerday');
    const excluded = run([{ ...seed, excluded: true }, echo], createEmptyReviewRules(), result.replacementMap);
    expect(excluded.sourceResults[0]?.transformedName).toBe('summerday.log');
    expect(excluded.outputText).toContain('echo summerday');
    expect(excluded.resolvedFindings).toHaveLength(0);
  });

  it('uses one label when different sensitive fields contain the same value', () => {
    const result = run([source('token=summerday\npassword=summerday\nsummerday')]);
    expect(result.outputText).toBe('token=PASSWORD_1\npassword=PASSWORD_1\nPASSWORD_1');
  });

  it('honors explicit Keep on the detected value', () => {
    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('credential', 'summerday')] = 'keep';
    expect(run([source('password=summerday\nsummerday')], rules).outputText)
      .toContain('password=summerday\nsummerday');
  });

  it.each(['cat', 'welcome'])('reviews %s independently of the original mask', (value) => {
    const sources = [source('password=' + value + '\nhello ' + value)];
    const result = run(sources);
    expect(result.outputText).toContain('password=PASSWORD_1\nhello ' + value);
    expect(result.summary.unresolvedCount).toBe(1);
    const rules = createEmptyReviewRules();
    const key = makeDecisionKey('possible_credential', value);
    rules.valueDecisions[key] = 'keep';
    const kept = run(sources, rules);
    expect(kept.outputText).toBe(result.outputText);
    expect(kept.summary.unresolvedCount).toBe(0);
    rules.valueDecisions[key] = 'mask';
    expect(run(sources, rules).outputText).toContain('password=PASSWORD_1\nhello PASSWORD_1');
  });
});

describe('pipeline: prefixed environment credentials', () => {
  it.each(['paste', 'file'] as const)('masks only credential values from %s', (origin) => {
    const content = [
      'DB_PASSWORD=summerday',
      'export SERVICE_API_KEY = "winter night" # keep',
      "GITHUB_TOKEN='autumnsky'",
      'PASSWORD_LENGTH=12',
      'DB_PASSWORD_ENABLED=yes',
      'NOTPASSWORD=unchanged',
      'echo summerday',
    ].join('\n');
    const result = runPipeline({
      revision: 1,
      sources: [createSource({ name: origin === 'file' ? '.env' : 'Paste', origin, content })],
      experimentalMl: false,
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });
    expect(result.outputText).toBe(
      content.replaceAll('summerday', 'PASSWORD_1')
        .replace('winter night', 'API_KEY_1')
        .replace('autumnsky', 'TOKEN_1'),
    );
  });
});

describe('embedded JSON credentials', () => {
  it('preserves log text and JSONL formatting across escaped and repeated values', () => {
    const content = [
      'INFO {"password":"summerday"} done',
      '{"password" : "a\\"b\\\\c", "hasPassword":true}',
      '{"api\\u004bey":"other-value","pin":1234}',
      'copy summerday',
    ].join('\n');
    const result = runPipeline({
      revision: 1,
      sources: [createSource({ name: 'app.log', content, origin: 'paste' })],
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'plain',
      replacementMap: createEmptyReplacementMap(),
    });
    expect(result.outputText).toBe([
      'INFO {"password":"PASSWORD_1"} done',
      '{"password" : "PASSWORD_2", "hasPassword":true}',
      '{"api\\u004bey":"API_KEY_1","pin":"PIN_1"}',
      'copy PASSWORD_1',
    ].join('\n'));
    expect(result.recheckFindings).toEqual([]);
  });

  it('flags an unmasked field in the assembled output', () => {
    const findings = recheckFinalOutput({
      outputText: 'INFO {"password":"summerday"}',
      rules: createEmptyReviewRules(),
      replacementMap: createEmptyReplacementMap(),
      resolvedFindings: [],
    });
    expect(findings).toMatchObject([{ category: 'json_secret', keptByUser: false }]);
  });
});
