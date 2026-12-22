import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSource } from '../../src/core/input.ts';
import { recheckFinalOutput } from '../../src/core/output.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import {
  createEmptyReplacementMap,
  createEmptyReviewRules,
  makeDecisionKey,
} from '../../src/core/review.ts';
import {
  PREVIEW_BYTE_LIMIT,
  PREVIEW_CHAR_LIMIT,
  type ReviewRules,
  type SourceItem,
} from '../../src/core/types.ts';

const FIXTURE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'debug-session',
);

function loadFixture(fileName: string): string {
  return readFileSync(join(FIXTURE_DIR, fileName), 'utf8');
}

function createSessionSources(): {
  envSource: SourceItem;
  jsonSource: SourceItem;
  logSource: SourceItem;
  jsonlSource: SourceItem;
  sources: SourceItem[];
} {
  // Stored as app.env on disk to avoid dotfile handling; passed as .env to exercise basename stripping and warnings.
  const envSource = createSource({
    id: 'env',
    name: '/Users/synthetic-dev/checkout/.env',
    content: loadFixture('app.env'),
    origin: 'file',
  });
  const jsonSource = createSource({
    id: 'json',
    name: 'response.json',
    content: loadFixture('response.json'),
    origin: 'file',
  });
  const logSource = createSource({
    id: 'log',
    name: 'service.log',
    content: loadFixture('service.log'),
    origin: 'file',
  });
  const jsonlSource = createSource({
    id: 'jsonl',
    name: 'events.jsonl',
    content: loadFixture('events.jsonl'),
    origin: 'file',
  });

  return {
    envSource,
    jsonSource,
    logSource,
    jsonlSource,
    sources: [envSource, jsonSource, logSource, jsonlSource],
  };
}

function createOverlapRules(): ReviewRules {
  const rules = createEmptyReviewRules();
  rules.customLiterals = [
    // Overlaps auto-detected password "ambervault-914" (#1)
    { id: 'cl-amber', literal: 'amber', labelPrefix: 'BRAND' },
    // Partially overlapping pair inside "xvelvet-pinez" (#1)
    { id: 'cl-velvet', literal: 'velvet-', labelPrefix: 'TAG' },
    { id: 'cl-pine', literal: 'et-pine', labelPrefix: 'TAG' },
  ];
  return rules;
}

describe('multi-input session regression suite (#5)', () => {
  it('redacts sensitive values across .env, JSON, prefixed logs, and JSONL while preserving unrelated text and exact unresolved counts', () => {
    const { envSource, jsonSource, logSource, jsonlSource, sources } = createSessionSources();

    expect(envSource.name).toBe('.env');
    expect(envSource.sensitiveFileWarning).toBeTruthy();
    expect(jsonSource.jsonValid).toBe(true);
    expect(logSource.format).toBe('log');
    expect(jsonlSource.jsonValid).toBe(false);

    const result = runPipeline({
      revision: 1,
      sources,
      rules: createOverlapRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    const out = result.outputText;

    // Raw sensitive values (and decoded/escaped variants) disappear from the full copied output
    const forbiddenSubstrings = [
      'maya.lin@example.com',
      'spruce-key-7731',
      'cedar-tok-5509',
      'ambervault-914',
      'vault-914',
      'maple-secret-602',
      'oak-k\\"ey\\\\99',
      '4815',
      'birch\\\\\\"sec\\\\\\\\21',
      'velvet-',
      'et-pine',
      'xvelvet',
      'pinez',
      'cobalt-ridge-\\u0034821',
    ];
    for (const secret of forbiddenSubstrings) {
      expect(out, `expected secret fragment to be absent: ${secret}`).not.toContain(secret);
    }

    // Valid JSON scans values only via CST, so the key survives in response.json;
    // JSONL is scanned as raw text lines, so the exact credential copy in the key is also masked.
    expect(out.match(/cobalt-ridge-4821/g)).toEqual(['cobalt-ridge-4821']);
    expect(out).toContain('"cobalt-ridge-4821": "key-name-preserved"');
    expect(out).toContain('"PASSWORD_1":"preserved-key-value"');

    // "welcome" is masked inside tempPassword, while the ambiguous unlabeled copy remains for review
    expect(out).toContain('"tempPassword":"PASSWORD_');
    expect(out).toContain('"msg":"welcome back"');

    // Prefixed .env assignments preserve surrounding syntax, quotes, and comments (#2)
    expect(out).toMatch(/^DB_PASSWORD=PASSWORD_1$/m);
    expect(out).toMatch(/^export BILLING_API_KEY = "API_KEY_1" # staging billing key$/m);
    expect(out).toMatch(/^WEBHOOK_TOKEN='TOKEN_1'$/m);

    // Overlapping rules protect the full covered range without leaking suffixes (#1)
    expect(out).toContain('"password": "BRAND_1"');
    expect(out).toContain('AUTH_PASSWORD=BRAND_1');
    expect(out).toContain('"traceNote": "xTAG_1z"');
    expect(out).toContain('tag=xTAG_1z');

    // Embedded JSON fields in logs and JSONL are masked while preserving log prefixes and formatting (#3)
    expect(out).toContain('2026-12-20T14:22:02Z WARN upstream {"password":"PASSWORD_1","hasPassword":true,"status":502} retrying');
    expect(out).toContain('2026-12-20T14:22:03Z ERROR payload {"api\\u004bey":"API_KEY_2","pin":"PIN_1","tokenCount":12}');
    expect(out).toContain('2026-12-20T14:22:04Z INFO cache miss Cobalt-Ridge-4821 followed by PASSWORD_1');

    // Unrelated text, near matches, and benign metadata remain intact
    const preservedSubstrings = [
      'APP_ENV=staging',
      'RETRY_LIMIT=3',
      'PASSWORD_LENGTH=24',
      'DB_PASSWORD_ENABLED=true',
      'NOTPASSWORD=plain-setting',
      'API_KEY_ROTATION_DAYS=30',
      'TOKEN_COUNT=18',
      'Cobalt-Ridge-4821',
      '"hasPassword": true',
      '"hasPassword":true',
      '"isSecret":false',
      '"tokenCount": 18',
      '"tokenCount":7',
      '"result": "timeout"',
      '2026-12-20T14:22:06Z INFO status=200 qty=3 price=$19.99 version=v2.4.1 err=ERR_TIMEOUT',
      'ORD-9042',
      'checkout-api.internal',
    ];
    for (const text of preservedSubstrings) {
      expect(out, `expected unrelated text to remain intact: ${text}`).toContain(text);
    }
    expect(out).not.toContain('/Users/synthetic-dev/checkout');

    expect(result.summary.unresolvedCount).toBe(
      result.recheckFindings.filter((f) => !f.keptByUser).length,
    );
    expect(result.summary.keptCount).toBe(0);
    expect(
      result.recheckFindings.map((f) => [f.category, f.snippet, f.keptByUser]),
    ).toEqual([
      ['identifier', 'ORD-9042', false],
      ['identifier', 'ORD-9042', false],
      ['identifier', 'ORD-9042', false],
      ['hostname', 'checkout-api.internal', false],
      ['possible_credential', 'welcome', false],
    ]);
    expect(result.summary.unresolvedCount).toBe(5);
    expect(result.summary.totalJsonTypeChanges).toBe(0);
  });

  it('keeps replacement labels consistent across source reorders and removes repeat propagation when seeds are excluded (#4)', () => {
    const { envSource, jsonSource, logSource, jsonlSource, sources } = createSessionSources();
    const headingEcho = createSource({
      id: 'heading-echo',
      name: 'spruce-key-7731-trace.log',
      content: 'INFO saw spruce-key-7731 in trace',
      origin: 'file',
    });

    const rules = createOverlapRules();
    const first = runPipeline({
      revision: 1,
      sources: [...sources, headingEcho],
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(first.outputText).toContain('## API_KEY_1-trace.log');
    expect(first.outputText).toContain('INFO saw API_KEY_1 in trace');
    expect(first.outputText).not.toContain('spruce-key-7731');

    // Reorder sources with sticky replacement map: labels stay identical
    const reordered = runPipeline({
      revision: 2,
      sources: [headingEcho, jsonlSource, logSource, jsonSource, envSource],
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: first.replacementMap,
    });

    expect(reordered.outputText).toContain('## API_KEY_1-trace.log');
    expect(reordered.outputText).toContain('INFO saw API_KEY_1 in trace');
    expect(reordered.outputText).not.toContain('spruce-key-7731');

    // Exclude the seed source (.env): spruce-key-7731 is no longer seeded, so headingEcho stays raw
    const excluded = runPipeline({
      revision: 3,
      sources: [{ ...envSource, excluded: true }, headingEcho],
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: first.replacementMap,
    });

    expect(excluded.sourceResults).toHaveLength(1);
    expect(excluded.sourceResults[0]?.transformedName).toBe('spruce-key-7731-trace.log');
    expect(excluded.outputText).toContain('INFO saw spruce-key-7731 in trace');
    expect(excluded.resolvedFindings).toHaveLength(0);
  });

  it('respects deliberate Keep choices on a secret, an ambiguous repeat, and an overlapping custom literal', () => {
    const { sources } = createSessionSources();
    const rules = createOverlapRules();

    // User deliberately keeps an email, the ambiguous repeated word "welcome", and the shorter overlapping literal "amber"
    rules.valueDecisions[makeDecisionKey('email', 'maya.lin@example.com')] = 'keep';
    rules.valueDecisions[makeDecisionKey('possible_credential', 'welcome')] = 'keep';
    rules.valueDecisions[makeDecisionKey('custom_literal', 'amber')] = 'keep';

    const result = runPipeline({
      revision: 1,
      sources,
      rules,
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    // Deliberately kept email remains intact and is tracked as keptByUser (not unresolved)
    expect(result.outputText.match(/maya\.lin@example\.com/g)).toHaveLength(4);
    expect(result.recheckFindings.filter((f) => f.snippet === 'maya.lin@example.com')).toHaveLength(4);
    expect(
      result.recheckFindings
        .filter((f) => f.snippet === 'maya.lin@example.com')
        .every((f) => f.keptByUser),
    ).toBe(true);

    // Deliberately kept possible_credential stays intact and drops out of unresolvedCount
    expect(result.outputText).toContain('"msg":"welcome back"');
    expect(
      result.recheckFindings.filter((f) => f.category === 'possible_credential' && f.keptByUser),
    ).toHaveLength(1);

    // Keeping the shorter custom literal "amber" does NOT cancel the auto-mask on "ambervault-914" (#1)
    expect(result.outputText).not.toContain('ambervault-914');
    expect(result.outputText).not.toContain('vault-914');

    // Exact kept and unresolved counts
    expect(result.summary.keptCount).toBe(5);
    expect(result.summary.unresolvedCount).toBe(4);
    expect(
      result.recheckFindings
        .filter((f) => !f.keptByUser)
        .map((f) => [f.category, f.snippet]),
    ).toEqual([
      ['identifier', 'ORD-9042'],
      ['identifier', 'ORD-9042'],
      ['identifier', 'ORD-9042'],
      ['hostname', 'checkout-api.internal'],
    ]);
  });

  it('masks sensitive values and preserves counts beyond the bounded preview limit', () => {
    const { envSource, jsonSource, logSource, jsonlSource } = createSessionSources();

    const paddingLine = '2026-12-20T14:22:00Z INFO heartbeat ok queue_depth=0\n';
    const repeatCount = Math.ceil((PREVIEW_BYTE_LIMIT + 16_384) / paddingLine.length);
    const largeLog = createSource({
      id: 'large-log',
      name: 'large-service.log',
      content: paddingLine.repeat(repeatCount) + logSource.content,
      origin: 'file',
    });

    const tailEnv = createSource({
      id: 'tail-env',
      name: 'tail.env',
      content: [
        'TAIL_DB_PASSWORD=cobalt-ridge-4821',
        'TAIL_API_KEY="glacier-key-3319"',
        'TAIL_SENTINEL=tail-still-intact',
      ].join('\n'),
      origin: 'file',
    });

    const result = runPipeline({
      revision: 1,
      sources: [largeLog, envSource, jsonSource, jsonlSource, tailEnv],
      rules: createOverlapRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
    });

    expect(result.outputText.length).toBeGreaterThan(PREVIEW_CHAR_LIMIT);
    expect(result.summary.outputBytes).toBeGreaterThan(PREVIEW_BYTE_LIMIT);

    // Confirm the trailing sensitive fixture sits strictly past the preview slice
    const previewSlice = result.outputText.slice(0, PREVIEW_CHAR_LIMIT);
    expect(previewSlice).not.toContain('TAIL_SENTINEL=tail-still-intact');
    expect(previewSlice).not.toContain('glacier-key-3319');

    // Full copied output preserves the trailing sentinel and masks trailing secrets
    expect(result.outputText).toContain('TAIL_SENTINEL=tail-still-intact');
    expect(result.outputText).toContain('TAIL_DB_PASSWORD=PASSWORD_1');
    expect(result.outputText).toContain('TAIL_API_KEY="API_KEY_');
    expect(result.outputText).not.toContain('glacier-key-3319');
    expect(result.outputText).not.toContain('ambervault-914');
    expect(result.outputText).not.toContain('vault-914');
    expect(result.outputText).not.toContain('oak-k\\"ey\\\\99');
    expect(result.outputText).not.toContain('maya.lin@example.com');
    expect(result.outputText).toContain('2026-12-20T14:22:06Z INFO status=200 qty=3 price=$19.99 version=v2.4.1 err=ERR_TIMEOUT');

    // Unresolved count matches the exact unreviewed findings even beyond the preview cutoff
    expect(result.summary.unresolvedCount).toBe(5);
    expect(
      result.recheckFindings.map((f) => [f.category, f.snippet, f.keptByUser]),
    ).toEqual([
      ['identifier', 'ORD-9042', false],
      ['identifier', 'ORD-9042', false],
      ['identifier', 'ORD-9042', false],
      ['hostname', 'checkout-api.internal', false],
      ['possible_credential', 'welcome', false],
    ]);
  });

  it('flags an unmasked embedded JSON secret left in assembled output (#3)', () => {
    const findings = recheckFinalOutput({
      outputText: '2026-12-20T14:22:02Z WARN upstream {"password":"unmasked-synthetic-pass"} retrying',
      rules: createEmptyReviewRules(),
      replacementMap: createEmptyReplacementMap(),
      resolvedFindings: [],
    });

    expect(findings).toMatchObject([
      {
        category: 'json_secret',
        snippet: 'unmasked-synthetic-pass',
        keptByUser: false,
      },
    ]);
  });
});
