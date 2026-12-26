import { describe, expect, it } from 'vitest';
import {
  detectAllFindings,
  detectTextFindings,
  isSensitiveJsonKey,
  normalizeFieldKey,
  normalizeLookupKey,
} from '../../src/core/detection.ts';
import { createSource } from '../../src/core/input.ts';
import {
  assignReplacementLabels,
  collectLiteralPlaceholderCollisions,
  createEmptyReplacementMap,
  createEmptyReviewRules,
  isGeneratedPlaceholder,
  makeDecisionKey,
  resolveOverlaps,
} from '../../src/core/review.ts';
import type { RawFinding, ReviewRules } from '../../src/core/types.ts';

describe('detection: helpers', () => {
  it('normalizes field keys across snake_case, camelCase, kebab-case, and spaces', () => {
    expect(normalizeFieldKey('access_token')).toBe('accesstoken');
    expect(normalizeFieldKey('accessToken')).toBe('accesstoken');
    expect(normalizeFieldKey('access-token')).toBe('accesstoken');
    expect(normalizeFieldKey('Access Token')).toBe('accesstoken');
  });

  it('recognizes sensitive JSON keys and avoids benign metadata keys', () => {
    expect(isSensitiveJsonKey('password')).toBe(true);
    expect(isSensitiveJsonKey('access_token')).toBe(true);
    expect(isSensitiveJsonKey('accessToken')).toBe(true);
    expect(isSensitiveJsonKey('access-token')).toBe(true);
    expect(isSensitiveJsonKey('clientSecret')).toBe(true);
    expect(isSensitiveJsonKey('X-API-Key')).toBe(true);
    expect(isSensitiveJsonKey('db_password')).toBe(true);

    expect(isSensitiveJsonKey('tokenCount')).toBe(false);
    expect(isSensitiveJsonKey('hasPassword')).toBe(false);
    expect(isSensitiveJsonKey('isSecret')).toBe(false);
    expect(isSensitiveJsonKey('customerId')).toBe(false);
  });

  it('normalizes email lookup keys to lowercase while keeping secrets case-sensitive', () => {
    expect(normalizeLookupKey('email', 'Maya@Example.COM')).toBe('maya@example.com');
    expect(normalizeLookupKey('api_key', 'AbC123')).toBe('AbC123');
    expect(normalizeLookupKey('custom_literal', 'SecretValue')).toBe('SecretValue');
    expect(normalizeLookupKey('credential', 'PassWord')).toBe('PassWord');
  });
});

describe('detection: default-masked categories', () => {
  const rules = createEmptyReviewRules();

  it('detects Authorization, Proxy-Authorization, X-API-Key, Cookie, Set-Cookie, and URL credentials', () => {
    const text = [
      'Authorization: Bearer my-bearer-tok-999',
      'Authorization: Basic dXNlcjpwYXNz',
      'Proxy-Authorization: Token proxy-tok-123',
      'X-API-Key: custom-header-key-42',
      'Cookie: session_id=abc123; theme=dark',
      'Set-Cookie: sid=xyz789; Path=/; HttpOnly; Secure',
      'postgres://admin:s3cr3tPass@db-prod-01.internal:5432/app',
    ].join('\n');

    const findings = resolveOverlaps(
      detectTextFindings({ sourceId: 's1', target: 'content', text, jsonValid: false, rules }),
    );
    const maskedValues = findings
      .filter((f) => f.severity === 'mask' && f.category === 'credential')
      .map((f) => f.matchValue);

    expect(maskedValues).toContain('my-bearer-tok-999');
    expect(maskedValues).toContain('dXNlcjpwYXNz');
    expect(maskedValues).toContain('proxy-tok-123');
    expect(maskedValues).toContain('custom-header-key-42');
    expect(maskedValues).toContain('abc123');
    expect(maskedValues).toContain('xyz789');
    expect(maskedValues).toContain('admin:s3cr3tPass');
  });

  it('detects multiline private key blocks', () => {
    const key = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEA0synthetic0data0only',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const text = `header\n${key}\nfooter`;

    const findings = detectTextFindings({ sourceId: 's1', target: 'content', text, jsonValid: false, rules });
    const pk = findings.find((f) => f.category === 'private_key');
    expect(pk).toBeDefined();
    expect(pk?.severity).toBe('mask');
    expect(pk?.labelPrefix).toBe('PRIVATE_KEY');
    expect(pk?.matchValue).toBe(key);
  });

  it('detects recognized API key and JWT formats', () => {
    const samples = [
      'AKIAIOSFODNN7EXAMPLE',
      'ghp_1234567890abcdefghijklmnopqrstuv',
      'sk-proj-1234567890abcdefghijklmnop',
      'xoxb-1234567890-abcdefghij',
      'AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe',
      'sk_test_1234567890abcdefghijklmnop',
      'SG.abcdefghijklmnop.qrstuvwxyz123456',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    ];

    for (const token of samples) {
      const findings = detectTextFindings({
        sourceId: 's1',
        target: 'content',
        text: `key=${token}`,
        jsonValid: false,
        rules,
      });
      const match = findings.find((f) => f.matchValue === token);
      expect(match, `expected secret detection for ${token}`).toBeDefined();
      expect(match?.severity).toBe('mask');
    }
  });

  it('detects email addresses including inside filenames', () => {
    const text = 'contact=Maya@Example.com and file maya@example.com.log';
    const findings = detectTextFindings({ sourceId: 's1', target: 'content', text, jsonValid: false, rules });
    const emails = findings.filter((f) => f.category === 'email');

    expect(emails).toHaveLength(2);
    expect(emails[0]?.matchValue).toBe('Maya@Example.com');
    expect(emails[0]?.lookupKey).toBe('maya@example.com');
    expect(emails[1]?.matchValue).toBe('maya@example.com');
    expect(emails[1]?.lookupKey).toBe('maya@example.com');

    const hyphenated = detectTextFindings({
      sourceId: 's1',
      target: 'name',
      text: 'maya@example.com-trace.log',
      jsonValid: false,
      rules,
    });
    const hyphenEmails = hyphenated.filter((f) => f.category === 'email');
    expect(hyphenEmails).toHaveLength(1);
    expect(hyphenEmails[0]?.matchValue).toBe('maya@example.com');
    expect(hyphenEmails[0]?.lookupKey).toBe('maya@example.com');
  });

  it('detects sensitive JSON keys across naming styles and nested arrays', () => {
    const json = JSON.stringify({
      password: 'p1',
      access_token: 't1',
      refreshToken: 't2',
      'client-secret': 's1',
      api_keys: ['k1', ['k2']],
      empty: '',
      nullable: null,
      pin: 1234,
      secretFlag: true,
    });

    const findings = resolveOverlaps(
      detectTextFindings({ sourceId: 's1', target: 'content', text: json, jsonValid: true, rules }),
    );
    const secrets = findings.filter((f) => f.category === 'json_secret');

    expect(secrets.map((f) => f.matchValue)).toEqual(['p1', 't1', 't2', 's1', 'k1', 'k2', '1234']);
    expect(secrets.every((f) => f.jsonInfo !== undefined)).toBe(true);
  });
});

describe('detection: suggested categories & negative tests', () => {
  const rules = createEmptyReviewRules();

  it('suggests IP addresses, user directories, hostnames, phone numbers, and identifiers', () => {
    const text = [
      'ip=10.24.0.15',
      'mac=/Users/alice/app/src/index.ts',
      'linux=/home/bob/service.log',
      'win=C:\\Users\\carol\\project\\main.ts',
      'host=db-prod-01.internal svc=payments.svc.cluster.local url=https://api.corp.example.com/v1',
      'phone=+1-555-234-5678 alt=(555) 234-5678',
      'customer=CUST-8841 uuid=550e8400-e29b-41d4-a716-446655440000',
    ].join('\n');

    const findings = resolveOverlaps(
      detectTextFindings({ sourceId: 's1', target: 'content', text, jsonValid: false, rules }),
    );
    const byCat = (cat: string) => findings.filter((f) => f.category === cat).map((f) => f.matchValue);

    expect(byCat('ip_address')).toContain('10.24.0.15');
    expect(byCat('user_dir')).toEqual(['/Users/alice', '/home/bob', 'C:\\Users\\carol']);
    expect(byCat('hostname')).toContain('db-prod-01.internal');
    expect(byCat('hostname')).toContain('payments.svc.cluster.local');
    expect(byCat('hostname')).toContain('api.corp.example.com');
    expect(byCat('phone')).toContain('+1-555-234-5678');
    expect(byCat('phone')).toContain('(555) 234-5678');
    expect(byCat('identifier')).toContain('CUST-8841');
    expect(byCat('identifier')).toContain('550e8400-e29b-41d4-a716-446655440000');
    expect(findings.every((f) => f.severity === 'suggest')).toBe(true);
  });

  it('does not falsely flag timestamps, status codes, prices, quantities, versions, error codes, line refs, or code member access', () => {
    const cleanText = [
      '2026-12-19T21:55:00Z INFO status=200 qty=3 price=$19.99 total=42.50',
      'node=v20.16.0 pkg=1.2.3 err=ERR_TIMEOUT ECONNREFUSED HTTP-504 RFC-8259',
      'at app.ts:42 in payment.result console.log(Math.max(1, 2)) process.env.PORT',
      'files: index.html package.json trace.log',
    ].join('\n');

    const findings = detectTextFindings({
      sourceId: 's1',
      target: 'content',
      text: cleanText,
      jsonValid: false,
      rules,
    });
    expect(findings).toEqual([]);
  });

  it('detects payment example accurately with no false positives', () => {
    const log = createSource({
      id: 'log',
      name: 'Service log',
      content: 'INFO retry customer=CUST-8841 email=maya@example.com',
      origin: 'example',
    });
    const json = createSource({
      id: 'json',
      name: 'API response',
      content: '{"customerId":"CUST-8841","email":"maya@example.com","payment":{"result":"timeout"}}',
      origin: 'example',
    });

    const findings = resolveOverlaps(detectAllFindings([log, json], rules));
    expect(findings.map((f) => [f.sourceId, f.category, f.severity, f.labelPrefix, f.lookupKey])).toEqual([
      ['json', 'identifier', 'suggest', 'CUSTOMER', 'CUST-8841'],
      ['json', 'email', 'mask', 'EMAIL', 'maya@example.com'],
      ['log', 'identifier', 'suggest', 'CUSTOMER', 'CUST-8841'],
      ['log', 'email', 'mask', 'EMAIL', 'maya@example.com'],
    ]);
  });

  it('supports custom literals and custom fields in both text and JSON', () => {
    const customRules: ReviewRules = {
      valueDecisions: {},
      categoryDecisions: {},
      customLiterals: [{ id: 'cl1', literal: 'ProjectFalcon', labelPrefix: 'PROJECT' }],
      customFields: [{ id: 'cf1', fieldName: 'tenant_code', labelPrefix: 'TENANT' }],
    };

    const logSrc = createSource({
      id: 'l1',
      name: 'ProjectFalcon.log',
      content: 'name=ProjectFalcon tenantCode=ACME-99',
      origin: 'paste',
    });
    const jsonSrc = createSource({
      id: 'j1',
      name: 'data.json',
      content: '{"tenant-code":"ACME-99","note":"ProjectFalcon"}',
      origin: 'paste',
    });

    const findings = resolveOverlaps(detectAllFindings([logSrc, jsonSrc], customRules));
    expect(findings.every((f) => f.userDefined && f.severity === 'mask')).toBe(true);
    expect(findings.some((f) => f.target === 'name' && f.matchValue === 'ProjectFalcon')).toBe(true);
    expect(findings.filter((f) => f.category === 'custom_field' && f.matchValue === 'ACME-99')).toHaveLength(2);
  });
});

describe('review: overlaps, stickiness, and collision avoidance', () => {
  it('enforces overlap precedence: userDefined > severity > longer span > earliest offset', () => {
    const base: Omit<RawFinding, 'id' | 'start' | 'end' | 'category' | 'severity' | 'userDefined' | 'matchValue' | 'lookupKey'> = {
      sourceId: 's1',
      target: 'content',
      reason: 'test',
      labelPrefix: 'TEST',
    };

    // userDefined short beats auto mask long
    const r1 = resolveOverlaps([
      { ...base, id: 'auto', start: 0, end: 10, category: 'credential', severity: 'mask', userDefined: false, matchValue: '0123456789', lookupKey: '0123456789' },
      { ...base, id: 'user', start: 2, end: 5, category: 'custom_literal', severity: 'mask', userDefined: true, matchValue: '234', lookupKey: '234' },
    ]);
    expect(r1).toMatchObject([{ id: 'user', start: 0, end: 10 }]);

    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('custom_literal', '234')] = 'keep';
    const kept = resolveOverlaps([
      { ...base, id: 'auto', start: 0, end: 10, category: 'credential', severity: 'mask', userDefined: false, matchValue: '0123456789', lookupKey: '0123456789' },
      { ...base, id: 'user', start: 2, end: 5, category: 'custom_literal', severity: 'mask', userDefined: true, matchValue: '234', lookupKey: '234' },
    ], rules);
    expect(kept).toMatchObject([{ id: 'auto', start: 0, end: 10 }]);

    // mask gives the label, and the longer suggest extends the range
    const r2 = resolveOverlaps([
      { ...base, id: 'sug', start: 0, end: 20, category: 'hostname', severity: 'suggest', userDefined: false, matchValue: 'a'.repeat(20), lookupKey: 'a'.repeat(20) },
      { ...base, id: 'msk', start: 5, end: 10, category: 'email', severity: 'mask', userDefined: false, matchValue: 'b'.repeat(5), lookupKey: 'b'.repeat(5) },
    ]);
    expect(r2).toMatchObject([{ id: 'msk', start: 0, end: 20 }]);

    // longer beats shorter at same severity
    const r3 = resolveOverlaps([
      { ...base, id: 'short', start: 0, end: 5, category: 'credential', severity: 'mask', userDefined: false, matchValue: '12345', lookupKey: '12345' },
      { ...base, id: 'long', start: 0, end: 12, category: 'credential', severity: 'mask', userDefined: false, matchValue: '123456789012', lookupKey: '123456789012' },
    ]);
    expect(r3.map((f) => f.id)).toEqual(['long']);
  });

  it('keeps replacement labels session-sticky across reorders and edits without mutating existingMap', () => {
    const rules = createEmptyReviewRules();
    const s1 = createSource({ id: 'a', name: 'a.log', content: 'email=alice@example.com', origin: 'paste' });
    const s2 = createSource({ id: 'b', name: 'b.log', content: 'email=bob@example.com', origin: 'paste' });

    const initialMap = createEmptyReplacementMap();
    const first = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([s1, s2], rules)),
      sources: [s1, s2],
      rules,
      existingMap: initialMap,
    });

    expect(initialMap.entries).toEqual({});
    expect(first.resolved.find((f) => f.lookupKey === 'alice@example.com')?.replacementLabel).toBe('EMAIL_1');
    expect(first.resolved.find((f) => f.lookupKey === 'bob@example.com')?.replacementLabel).toBe('EMAIL_2');

    // Reorder sources (bob first, alice second) using previous map
    const reordered = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([s2, s1], rules)),
      sources: [s2, s1],
      rules,
      existingMap: first.nextMap,
    });

    expect(reordered.resolved.find((f) => f.lookupKey === 'alice@example.com')?.replacementLabel).toBe('EMAIL_1');
    expect(reordered.resolved.find((f) => f.lookupKey === 'bob@example.com')?.replacementLabel).toBe('EMAIL_2');
    expect(isGeneratedPlaceholder('EMAIL_1', reordered.nextMap)).toBe(true);
    expect(isGeneratedPlaceholder('EMAIL_99', reordered.nextMap)).toBe(false);
  });

  it('avoids collisions with literal placeholders already present in input', () => {
    const rules = createEmptyReviewRules();
    const src = createSource({
      id: 's1',
      name: 'log.txt',
      content: 'existing=EMAIL_1 email=alice@example.com email=bob@example.com',
      origin: 'paste',
    });

    const collisions = collectLiteralPlaceholderCollisions([src]);
    expect(collisions.has('EMAIL_1')).toBe(true);

    const { resolved } = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([src], rules)),
      sources: [src],
      rules,
      existingMap: createEmptyReplacementMap(),
    });

    expect(resolved.map((f) => f.replacementLabel)).toEqual(['EMAIL_2', 'EMAIL_3']);
  });

  it('assigns same label to emails differing only by case, different labels to case-distinct secrets', () => {
    const rules = createEmptyReviewRules();
    const src = createSource({
      id: 's1',
      name: 's.log',
      content: 'email=Maya@Example.com email=maya@example.com password=SecretA password=secreta',
      origin: 'paste',
    });

    const { resolved } = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([src], rules)),
      sources: [src],
      rules,
      existingMap: createEmptyReplacementMap(),
    });

    const emails = resolved.filter((f) => f.category === 'email');
    expect(emails[0]?.replacementLabel).toBe('EMAIL_1');
    expect(emails[1]?.replacementLabel).toBe('EMAIL_1');

    const passwords = resolved.filter((f) => f.category === 'credential');
    expect(passwords[0]?.replacementLabel).toBe('PASSWORD_1');
    expect(passwords[1]?.replacementLabel).toBe('PASSWORD_2');
  });

  it('supports user valueDecision overrides', () => {
    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('email', 'maya@example.com')] = 'keep';

    const src = createSource({
      id: 's1',
      name: 's.log',
      content: 'email=maya@example.com',
      origin: 'paste',
    });

    const { resolved } = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([src], rules)),
      sources: [src],
      rules,
      existingMap: createEmptyReplacementMap(),
    });

    expect(resolved[0]?.action).toBe('keep');
    expect(resolved[0]?.userOverride).toBe(true);
    expect(resolved[0]?.replacementLabel).toBeUndefined();
  });

  it('applies rules.customLabels for custom literals and built-in masked values and stays sticky on reorder', () => {
    const baseRules = createEmptyReviewRules();
    baseRules.customLiterals.push({ id: 'cl-port', literal: '5002', labelPrefix: 'VALUE' });

    const s1 = createSource({
      id: 'log',
      name: 'service.log',
      content: 'listen=5002 email=maya@example.com',
      origin: 'paste',
    });
    const s2 = createSource({
      id: 'json',
      name: 'config.json',
      content: '{"port":"5002","email":"maya@example.com"}',
      origin: 'paste',
    });

    // Without customLabels, defaults apply (VALUE_1 and EMAIL_1)
    const defaultAssigned = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([s1, s2], baseRules)),
      sources: [s1, s2],
      rules: baseRules,
      existingMap: createEmptyReplacementMap(),
    });
    expect(defaultAssigned.resolved.filter((f) => f.lookupKey === '5002').map((f) => f.replacementLabel)).toEqual([
      'VALUE_1',
      'VALUE_1',
    ]);
    expect(
      defaultAssigned.resolved.filter((f) => f.lookupKey === 'maya@example.com').map((f) => f.replacementLabel),
    ).toEqual(['EMAIL_1', 'EMAIL_1']);

    // With customLabels, renamed labels apply consistently and survive reorder
    const renamedRules: ReviewRules = {
      ...baseRules,
      customLabels: {
        [makeDecisionKey('custom_literal', '5002')]: 'PORT_1',
        [makeDecisionKey('email', 'maya@example.com')]: 'CUSTOMER_EMAIL',
      },
    };
    const existingMap = createEmptyReplacementMap();
    const renamed = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([s1, s2], renamedRules)),
      sources: [s1, s2],
      rules: renamedRules,
      existingMap,
    });

    expect(existingMap.entries).toEqual({});
    expect(renamed.resolved.filter((f) => f.lookupKey === '5002').map((f) => f.replacementLabel)).toEqual([
      'PORT_1',
      'PORT_1',
    ]);
    expect(
      renamed.resolved.filter((f) => f.lookupKey === 'maya@example.com').map((f) => f.replacementLabel),
    ).toEqual(['CUSTOMER_EMAIL', 'CUSTOMER_EMAIL']);
    expect(isGeneratedPlaceholder('PORT_1', renamed.nextMap)).toBe(true);
    expect(isGeneratedPlaceholder('CUSTOMER_EMAIL', renamed.nextMap)).toBe(true);

    // Reorder sources and confirm labels remain unchanged
    const reordered = assignReplacementLabels({
      findings: resolveOverlaps(detectAllFindings([s2, s1], renamedRules)),
      sources: [s2, s1],
      rules: renamedRules,
      existingMap: renamed.nextMap,
    });
    expect(reordered.resolved.filter((f) => f.lookupKey === '5002').map((f) => f.replacementLabel)).toEqual([
      'PORT_1',
      'PORT_1',
    ]);
    expect(
      reordered.resolved.filter((f) => f.lookupKey === 'maya@example.com').map((f) => f.replacementLabel),
    ).toEqual(['CUSTOMER_EMAIL', 'CUSTOMER_EMAIL']);
  });
});
