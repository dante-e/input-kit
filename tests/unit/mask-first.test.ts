import { describe, expect, it } from 'vitest';
import { createPaymentExampleSources, createSource } from '../../src/core/input.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules, makeDecisionKey } from '../../src/core/review.ts';
import type { SourceItem } from '../../src/core/types.ts';

const source = (content: string, name = 'app.log') => createSource({ name, content, origin: 'paste' });

function run(sources: SourceItem[], rules = createEmptyReviewRules()) {
  return runPipeline({
    revision: 1,
    sources,
    rules,
    cleanup: createDefaultCleanupOptions(),
    outputFormat: 'plain',
    replacementMap: createEmptyReplacementMap(),
  });
}
const output = (content: string, name?: string) => run([source(content, name)]).outputText;

describe('mask first', () => {
  it('masks the example without a decision', () => {
    const { outputText, summary } = run(createPaymentExampleSources());
    expect(outputText).not.toMatch(/CUST-8841|maya/);
    expect(summary.unresolvedCount).toBe(0);
  });

  it('masks what the model finds, including passwords', () => {
    expect(output('INFO customer=cust_92a8f1b done')).toBe('INFO customer=CUSTOMER_1 done');
    expect(output('{"xSessionHash":"9f8e7d6c5b4a3210"}', 'a.json')).not.toContain('9f8e7d6c5b4a3210');
  });

  it('shows a value again when the user keeps it', () => {
    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('identifier', 'cust_92a8f1b')] = 'keep';
    const text = 'INFO customer=cust_92a8f1b done, cust_92a8f1b';
    expect(run([source(text)], rules).outputText).toBe(text);
  });

  it('masks copies that the model does not notice on their own', () => {
    const { outputText } = run([
      source('INFO customer=cust_92a8f1b done\nnothing to see at cust_92a8f1b today, xcust_92a8f1b'),
      source('{"note":"see cust_92a8f1b","n":1}', 'note.json'),
    ]);
    expect(outputText.match(/CUSTOMER_1/g)).toHaveLength(3);
    // A longer value that contains the copy is another value.
    expect(outputText).not.toContain('xCUSTOMER');
  });

  it('keeps addresses of this machine', () => {
    for (const text of ['dial tcp 127.0.0.1:5432 refused', 'listening on 0.0.0.0:80', 'connect ::1 failed']) {
      expect(output(text)).toBe(text);
    }
    expect(output('dial tcp 10.0.0.4:5432 refused')).toBe('dial tcp IP_1:5432 refused');
  });

  it('asks about copies of a short password', () => {
    const { outputText, summary } = run([source('password=admin\nINFO opened the admin page')]);
    expect(outputText).toBe('password=PASSWORD_1\nINFO opened the admin page');
    expect(summary.unresolvedCount).toBe(1);
  });

  it('leaves settings readable', () => {
    expect(output('DB_PASSWORD_ENABLED=yes')).toBe('DB_PASSWORD_ENABLED=yes');
  });
});

describe('code', () => {
  const code = [
    'import { readFile } from "node:fs/promises";',
    'export async function load(customerId: string) {',
    '  const customer = "cust_92a8f1b";',
    '  const password = "hunter2222";',
    '  return text.charCodeAt(customer);',
    '}',
  ].join('\n');

  it('masks what the rules find and only suggests what the model finds', () => {
    const src = source(code, 'load.ts');
    expect(src.format).toBe('code');
    const { outputText, summary } = run([src]);
    expect(outputText).toBe(code.replace('hunter2222', 'PASSWORD_1'));
    expect(summary.unresolvedCount).toBeGreaterThan(0);
  });

  it('masks a value that the model also finds in a log', () => {
    const { outputText } = run([source(code, 'load.ts'), source('INFO customer=cust_92a8f1b done')]);
    expect(outputText).not.toContain('cust_92a8f1b');
    expect(outputText).toContain('text.charCodeAt(customer)');
  });
});

describe('whole values', () => {
  it.each([
    ['user="Jordan Fakename (SYNTHETIC)" ok', 'user="USER_1" ok'],
    ['customer="Maria del Carmen Lopez" done', 'customer="CUSTOMER_1" done'],
    ["'LASTNAME' => 'Brandt Lopez',", "'LASTNAME' => 'NAME_1',"],
    ['name=Ada Brandt role=admin', 'name=NAME_1 role=admin'],
    ['postal="K1A 0B1" x', 'postal="POSTAL_1" x'],
    ['postal=K1A 0B1 x', 'postal=POSTAL_1 x'],
    ['cert_serial="00:FA:KE:12:34:56:78:9A"', 'cert_serial="FINGERPRINT_1"'],
    ['mac=00:1a:2b:3c:4d:5e up', 'mac=MAC_1 up'],
    ['sin="123-456-789"', 'sin="SIN_1"'],
    ['payload={"ssn_us": "000-00-0000"}', 'payload={"ssn_us": "SSN_1"}'],
    ['mongodb+srv://maya:hunter22@cluster0.example.invalid/x', 'mongodb+srv://CREDENTIAL_1@HOST_1/x'],
  ])('%s', (input, expected) => {
    expect(output(input)).toBe(expected);
  });

  it('gives a full name in JSON one label', () => {
    expect(output('{"name":"Maria Lopez","city":"Fairview Heights"}', 'a.json')).toBe(
      '{"name":"NAME_1","city":"CITY_1"}',
    );
  });

  it('masks a full name in running text and stops at the next ordinary word', () => {
    for (const name of ["Jean-François D'Amours-Côté", 'Jean-François Tremblay', "Maria O'Brien", 'Maria Smith-Jones']) {
      expect(output(`WARN bad header for user ${name}`)).toBe('WARN bad header for user USER_1');
      expect(output(`INFO user ${name} logged out`)).toBe('INFO user USER_1 logged out');
    }
    for (const rest of ["Can't connect", 'Content-Type mismatch', 'GET /cart', 'Safari/18.0']) {
      expect(output(`WARN bad header for user Maria ${rest}`)).toBe(`WARN bad header for user USER_1 ${rest}`);
    }
  });

  it('joins a name that has a stray hyphen before the last word', () => {
    expect(output("alert for user Chloé O'Sullivan- Gagnon from remote")).toBe('alert for user USER_1 from remote');
    expect(output('alert for user Maria - Retrying')).toBe('alert for user USER_1 - Retrying');
  });

  it('masks a whole encoded value in a URL query', () => {
    expect(output('GET /a?contact=Nadia%20Al-Mansoor HTTP/1.1')).toBe('GET /a?contact=NAME_1 HTTP/1.1');
    expect(output('GET /a?name=Chlo%C3%A9%20O%27Sullivan&page=2')).toBe('GET /a?name=NAME_1&page=2');
    expect(output('GET /a?customerName=Nadia+Al-Mansoor&page=2')).toBe('GET /a?customerName=CUSTOMER_1&page=2');
    const text = 'GET /a?q=blue%20shoes&sort=price%20asc&status=in%20progress';
    expect(output(text)).toBe(text);
  });

  it('keeps software versions and what happened to a session or token', () => {
    const text = 'INFO Session hijacking alert, token refreshed, agent "okhttp/4.12.0"';
    expect(output(text)).toBe(text);
    expect(output('{"log":"401 \\"-\\" \\"okhttp/4.12.0\\" 0.011"}\n{"n":1}')).toContain('okhttp/4.12.0');
    expect(output('INFO session kd83jf9s2ka closed')).toBe('INFO session SESSION_1 closed');
  });

  it('does not end a quoted name at an apostrophe', () => {
    expect(output("name='Jean D'Amours', city='Ajax'")).toBe("name='NAME_1', city='CITY_1'");
  });

  it('masks a name at any depth of escaped JSON', () => {
    let text = JSON.stringify({ user: { name: 'Zoë Müller-Ndiaye' } });
    for (let depth = 0; depth < 4; depth++) {
      const line = JSON.stringify({ log: `level=error payload=${text}` });
      // One line is JSON. Two lines are read as text.
      expect(output(line)).toBe(line.replace('Zoë Müller-Ndiaye', 'NAME_1'));
      expect(output(`${line}\n${line}`)).not.toMatch(/Zoë|Ndiaye/);
      text = JSON.stringify(text);
    }
  });

  it('keeps class names from printed objects', () => {
    for (const text of ['customer: CustomerData{id=1}', 'customer: CustomerDTO(id=1)', 'user: UserProfile{id=1}']) {
      expect(output(text)).toBe(text);
    }
    expect(output('INFO customer: Samira')).toBe('INFO customer: CUSTOMER_1');
  });

  it('gives a phone number in a URL the same label as the plain number', () => {
    for (const phone of ['%2B1-905-555-0142', '%2b1-905-555-0142']) {
      expect(output(`GET /x?phone=${phone}&page=2 for +1-905-555-0142`)).toBe('GET /x?phone=PHONE_1&page=2 for PHONE_1');
    }
    for (const phone of ['%28905%29%20555-0142', '%2B1%20(647)%20555-0183', '(647)%20555-0183']) {
      expect(output(`GET /x?phone=${phone}`)).toBe('GET /x?phone=PHONE_1');
    }
    expect(output('GET /x?note=call%20%2B1-905-555-0142')).toBe('GET /x?note=call%20PHONE_1');
    const text = 'GET /x?ids=1%2C2%2C3&date=2026-12-24%2010&sizes=12%20345%20678';
    expect(output(text)).toBe(text);
  });

  it('leaves times, unlabeled numbers and sentences alone', () => {
    for (const text of [
      '15:21:04 up 10:11:12',
      'batch 123-456-789 done',
      'code 000-00-0000',
      'msg="Failed to load the page"',
    ]) {
      expect(output(text)).toBe(text);
    }
  });
});
