import { describe, expect, it } from 'vitest';
import { createSource } from '../../src/core/input.ts';
import { ML_REASON } from '../../src/core/detection/ml/index.ts';
import { detectAllFindings } from '../../src/core/detection/orchestration.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules } from '../../src/core/review.ts';
import type { PipelineResult } from '../../src/core/types.ts';

function run(content: string, options: { stripAnsi?: boolean; name?: string } = {}): PipelineResult {
  return runPipeline({
    revision: 1,
    sources: [createSource({ id: 's', name: options.name ?? 'in.log', content, origin: 'paste' })],
    rules: createEmptyReviewRules(),
    cleanup: { ...createDefaultCleanupOptions(), stripAnsi: options.stripAnsi ?? true },
    outputFormat: 'plain',
    replacementMap: createEmptyReplacementMap(),
  });
}
const output = (content: string) => run(content).outputText;

describe('typed passwords are masked whole', () => {
  it.each([
    ['DB_PASSWORD=Tr0ub,dor;9&zz', 'DB_PASSWORD=PASSWORD_1'],
    ['JWT_SECRET=ab)cd]ef', 'JWT_SECRET=SECRET_1'],
    ['Server=db;User Id=x;Password=p@ss;word1;', 'Password=PASSWORD_1;'],
    ['Password=p4ss;Trusted Connection=yes', 'Password=PASSWORD_1;Trusted Connection=yes'],
    [String.raw`password=it's4secret`, 'password=PASSWORD_1'],
  ])('%s', (input, expected) => {
    expect(output(input)).toContain(expected);
  });

  it('still stops at a real boundary', () => {
    expect(output('GET /login?password=hunter22&next&page=2')).toBe('GET /login?password=PASSWORD_1&next&page=2');
    expect(output('login(password=hunter22, retries=2)')).toBe('login(password=PASSWORD_1, retries=2)');
    expect(output('{password:hunter22,mode:fast}')).toBe('{password:PASSWORD_1,mode:fast}');
    expect(output('password=hunter22<br>')).toBe('password=PASSWORD_1<br>');
    expect(output('curl "https://x.test/?password=hunter22"')).toContain('password=PASSWORD_1"');
    expect(output('token=abc123def,200,GET')).toBe('token=TOKEN_1,200,GET');
  });

  it('leaves code and types alone', () => {
    for (const code of [
      'function login(password: string): void {}',
      '  password: string): void',
      'const password = await prompt()',
      'password: {',
      'users.map(token => load(token))',
    ]) {
      expect(run(code).resolvedFindings.filter((f) => f.action === 'mask'), code).toEqual([]);
    }
  });
});

describe('URL credentials', () => {
  it.each([
    ['postgres://app:s3cr@tPw@db.example.com/x', 'postgres://CREDENTIAL_1@db.example.com/x'],
    ['postgres://admin:pa/ss#word@db.internal:5432/app', 'postgres://CREDENTIAL_1@db.internal:5432/app'],
    ['redis://:hunter22@cache:6379', 'redis://CREDENTIAL_1@cache:6379'],
  ])('%s', (input, expected) => {
    expect(output(input)).toBe(expected);
  });

  it('does not mistake a port and a query for a password', () => {
    expect(output('redis://cache:6379/0?owner=a@example.com')).toBe('redis://cache:6379/0?owner=EMAIL_1');
    expect(output('https://x.test:443/p?email=a@example.com')).toBe('https://x.test:443/p?email=EMAIL_1');
  });
});

describe('field shapes', () => {
  it.each([
    [`{'password': 'hunter22', 'user': 'x'}`, `{'password': 'PASSWORD_1', 'user': 'x'}`],
    [`"password"=>"hunter22"`, `"password"=>"PASSWORD_1"`],
    [`:password=>"hunter22"`, `:password=>"PASSWORD_1"`],
    ['[password] => hunter22', '[password] => PASSWORD_1'],
    [String.raw`body="{\"password\":\"hunter22\"}"`, String.raw`body="{\"password\":\"PASSWORD_1\"}"`],
    ['<password>hunter22</password>', '<password>PASSWORD_1</password>'],
    ['<ns:apiKey a="1"> k3y </ns:apiKey>', '<ns:apiKey a="1"> API_KEY_1 </ns:apiKey>'],
    ['dbPassword=hunter22', 'dbPassword=PASSWORD_1'],
    ['DB_PASS=qux', 'DB_PASS=PASSWORD_1'],
    ['pass=foo12345', 'pass=PASSWORD_1'],
    ['tool --password hunter22 --retries 2', 'tool --password PASSWORD_1 --retries 2'],
    ['tool --password=hunter22', 'tool --password=PASSWORD_1'],
    ['mysql -u root -phunter22 shop', 'mysql -u root -pPASSWORD_1 shop'],
    ['curl -s -u maya:hunter22 https://x.test', 'curl -s -u CREDENTIAL_1 https://x.test'],
    ['calling with Bearer 9f8a7b6c5d4e3f2a1b0c', 'calling with Bearer CREDENTIAL_1'],
  ])('%s', (input, expected) => {
    expect(output(input)).toBe(expected);
  });

  it('does not mask test counts, prose or placeholders', () => {
    for (const text of [
      'pass=12 fail=0',
      'pass: src/login2.test.ts',
      'low_pass=0.5',
      'use --password to log in',
      'run --password <password> --token $TOKEN',
    ]) {
      expect(output(text)).toBe(text);
    }
  });
});

describe('known formats', () => {
  it('masks card numbers with a valid check digit, and gives both spellings one label', () => {
    expect(output('card 4242424242424242 and 4242 4242 4242 4242')).toBe('card CARD_1 and CARD_1');
    expect(output('card_number=4111 1111 1111 1111 ok')).not.toContain('1111');
    expect(output('{"number":4242424242424242}')).toBe('{"number":"CARD_1"}');
    expect(output('batch 4242424242424241')).toContain('4242424242424241');
    expect(output('at=1734900000000000')).toContain('1734900000000000');
  });

  it('masks a labeled SSN and suggests one without a label', () => {
    expect(output('ssn 123-45-6789')).toBe('ssn SSN_1');
    const bare = run('value 123-45-6789');
    expect(bare.outputText).toContain('123-45-6789');
    expect(bare.summary.unresolvedCount).toBeGreaterThan(0);
  });

  it('masks a private key that was cut off before its end line', () => {
    const body = 'MIIEowIBAAKCAQEAx3Fq9ZpT8bWm1n5kQ2\nabcDEFghiJKLmnoPQRstuVWXyz0123';
    expect(output(`before\n-----BEGIN RSA PRIVATE KEY-----\n${body}\nafter the key`)).toBe(
      'before\nPRIVATE_KEY_1\nafter the key',
    );
    expect(output('looks for -----BEGIN PRIVATE KEY----- in the file')).toContain('BEGIN PRIVATE KEY');
  });

  it('masks provider tokens and webhook paths', () => {
    const text = [
      `npm_${'a1B2'.repeat(9)}`,
      `hf_${'aB3d'.repeat(8)}`,
      `whsec_${'5f8a'.repeat(8)}`,
      'https://hooks.slack.com/services/T0AAAAAAA/B0AAAAAAA/abcd1234efgh5678',
      `https://discord.com/api/webhooks/112233445566778899/${'aB3d'.repeat(8)}`,
    ].join('\n');
    expect(output(text)).toBe(
      'TOKEN_1\nTOKEN_2\nSECRET_1\nhttps://hooks.slack.com/services/SECRET_2\nhttps://discord.com/api/webhooks/SECRET_3',
    );
  });

  it('masks accented and URL-encoded emails whole, with one label per address', () => {
    expect(output('müller@example.de')).toBe('EMAIL_1');
    expect(output('to=maya@example.com url=/u?e=maya%40example.com')).toBe('to=EMAIL_1 url=/u?e=EMAIL_1');
  });
});

describe('colored logs', () => {
  const E = '\u001b';
  const cases: Array<[string, string]> = [
    [`${E}[36mpassword${E}[0m=hunter22`, 'password=PASSWORD_1'],
    [`password=${E}[31mhunter22${E}[0m done`, 'password=PASSWORD_1 done'],
    [`user ${E}[1mdante${E}[0m@example.com`, 'user EMAIL_1'],
    [`${E}[33mAuthorization:${E}[0m Bearer 9f8a7b6c5d4e3f2a1b0c`, 'Authorization: Bearer CREDENTIAL_1'],
    [`${E}[32mghp_abcdefghijklmnopqrstuvwxyz0123456789${E}[0m`, 'TOKEN_1'],
  ];
  it.each(cases)('%j', (input, expected) => {
    expect(run(input).outputText).toBe(expected);
    expect(run(input).summary.unresolvedCount).toBe(0);
  });

  it('masks the same values when ANSI removal is off, and keeps the other codes', () => {
    const { outputText } = run(`${E}[1mhi${E}[0m password=${E}[31mhunt${E}[1mer22${E}[0m`, { stripAnsi: false });
    expect(outputText).toBe(`${E}[1mhi${E}[0m password=${E}[31mPASSWORD_1${E}[0m`);
  });

  it('stays fast on a long line of unterminated codes', () => {
    const start = performance.now();
    expect(run(`${E}]`.repeat(50_000) + ' password=hunter22').outputText).toContain('password=PASSWORD_1');
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('reads through codes inside a JSON string', () => {
    const { outputText } = run(JSON.stringify({ message: `password=${E}[31mhunter22${E}[0m` }));
    expect(outputText).not.toContain('hunter22');
    expect(() => JSON.parse(outputText)).not.toThrow();
  });
});

describe('rules and model work together', () => {
  const all = (content: string) =>
    detectAllFindings(
      [createSource({ id: 's', name: 'in.log', content, origin: 'paste' })],
      createEmptyReviewRules(),
    ).filter((f) => f.target === 'content');

  it('never gives the model part of a value that a rule masked', () => {
    const text = [
      'DB_PASSWORD=Tr0ub,dor;9xK2&zz81',
      'postgres://app:s3cr@tPw81@db.example.com/x',
      '<password>hunter2222</password>',
      'card 4242 4242 4242 4242',
      '\u001b[31mBearer 9f8a7b6c5d4e3f2a1b0c\u001b[0m',
    ].join('\n');
    const findings = all(text);
    const masks = findings.filter((f) => f.severity === 'mask');
    for (const guess of findings.filter((f) => f.reason === ML_REASON)) {
      expect(masks.some((m) => m.start < guess.end && guess.start < m.end), guess.matchValue).toBe(false);
    }
  });

  it('lets the model suggest IDs beside values that the rules mask, in colored logs too', () => {
    const result = run('\u001b[36mpassword\u001b[0m=hunter22 customer=\u001b[32mcust_92a8f1b\u001b[0m');
    expect(result.outputText).toBe('password=PASSWORD_1 customer=cust_92a8f1b');
    const guess = result.outputHighlights.find((h) => h.kind === 'suggested');
    expect(result.outputText.slice(guess!.start, guess!.end)).toBe('cust_92a8f1b');
  });
});
