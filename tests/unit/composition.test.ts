import { describe, expect, it } from 'vitest';
import { composedCases, type Case } from '../composition/cases.ts';
import { check } from '../composition/report.ts';

const mask = (text: string): string => check({ name: '', text, leaks: [], keeps: [] }).out;
const sample = (cases: Case[], step: number): Case[] => cases.filter((_, i) => i % step === 0);

describe('nested formats', () => {
  it('leaks nothing from any payload in any two wrappers', () => {
    // An odd step meets every wrapper. `npm run test:composition` checks all of them.
    const cases = sample(composedCases(2), 3);
    const results = cases.map((c) => ({ name: c.name, ...check(c) }));
    expect(results.filter((r) => r.leaked.length > 0).map((r) => [r.name, r.leaked])).toEqual([]);
    expect(results.filter((r) => r.hidden.length > 0).length).toBeLessThan(cases.length * 0.01);
  });

  it('keeps JSON valid when it masks a number in a JSON line of a log', () => {
    const out = mask('starting\n{"level":"warn","order_id":88419923,"customer":{"ssn":536228194}}\ndone');
    expect(out).not.toContain('536228194');
    expect(() => JSON.parse(out.split('\n')[1]!)).not.toThrow();
  });

  it('finds the plain copy of a value that was first seen encoded', () => {
    const payload = Buffer.from('{"name":"Oskar Nyman","password":"Fjord!2291x"}').toString('base64');
    const out = mask(`token=${payload}\nretry with Fjord!2291x failed\nHi Oskar, please call`);
    expect(out).not.toMatch(/Fjord|Oskar/);
  });

  it('does not take part of another name for a copy', () => {
    const out = mask('{"product":{"name":"Robin Lamp"}}\n{"customer":{"name":"Robin Akerman"}}');
    expect(out).toContain('Robin Lamp');
    expect(out).not.toContain('Akerman');
  });

  it('ignores a compressed blob that expands too much', async () => {
    const { gzipSync } = await import('node:zlib');
    const blob = gzipSync('password=hunter2x99 '.repeat(100_000)).toString('base64');
    const start = performance.now();
    mask(`blob: ${blob}`);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('decodes a blob once, however many layers show it', () => {
    let text = Buffer.from('{"email":"ana@example.org"}').toString('base64');
    for (let i = 0; i < 4; i++) text = Buffer.from(JSON.stringify({ log: `data=${text}` })).toString('base64');
    const start = performance.now();
    expect(mask(`data=${text}`)).not.toContain(text.slice(40, 60));
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    ['open JSON', '{"'], ['nested JSON', '{"a":{'], ['escapes', '"a\\n'], ['quotes', '\\"'], ['percent signs', '%2525'],
    ['soft breaks', '=3D\n'], ['base64 lines', 'QUJD'.repeat(19) + '\n'], ['encoded words', '=?UTF-8?B?SmVhbg==?= '],
    ['address blocks', 'Ship to:\nLena Fischer\nx 1\n'], ['streets', '12 Kings '], ['directory names', 'cn=a,ou='],
  ])('stays fast on repeated %s', (_name, unit) => {
    const start = performance.now();
    mask(unit.repeat(Math.ceil(50_000 / unit.length)));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('running text', () => {
  it.each([
    ['send it to 10 Downing Street, London SW1A 2AA by Friday', 'Downing'],
    ['livrer au 12 rue de Rivoli, 75001 Paris demain', 'Rivoli'],
    ['wohnt in Hauptstraße 12, 10115 Berlin seit 2019', 'Hauptstra'],
    ['note: spoke with Marta Zielinska re refund', 'Zielinska'],
    ['insert into `users` (`name`, `email`) values (Femi Adebayo, femi@example.ng)', 'Femi A'],
    ['Ship to:\nLena Fischer\nKastanienallee 12\n10115 Berlin\n\nThanks', 'Kastanienallee'],
    ['Tel. 030 5550 1234', '5550'],
    ['Dec 25 18:28:11 laptop-ppatel-09 sshd[12]: ok', 'ppatel'],
    ['Dec 25 18:28:11 ppatel-mbp kernel: ok', 'ppatel'],
    ['hostname="laptop-ppatel-09.local"', 'ppatel'],
    ['hostname="Priyas-MacBook-Pro"', 'Priyas'],
    ['Aug 16 00:32:15 Noras-Air syslogd[314]: started', 'Noras'],
    ['Card 4000-0012-3456-7890 declined', '4000'],
    ['card number: 4000001234567890', '400000'],
    ['cn=Priya Patel,ou=Finance,dc=example,dc=com', 'Patel'],
    ['cn=Patel\\, Priya,ou=Finance,dc=example,dc=com', 'Patel'],
    ['uid=ppatel,ou=People,dc=example,dc=com', 'ppatel'],
    ['dc=example,ou=Staff,cn=Priya Patel', 'Patel'],
    ['Rent 221B Baker St, Apt 2 - ref# 1', 'Baker'],
    ['she lives at 48 Kings Road now', 'Kings'],
    [`jwt=eyJhbGciOiJIUzI1NiJ9.${Buffer.from('{"name":"Takahiro Sato"}').toString('base64url')}.c2lnbmF0dXJlLWhlcmU\nlogin by Takahiro`, 'Takahiro'],
  ])('masks %j', (text, secret) => {
    expect(mask(text)).not.toContain(secret);
  });

  it.each([
    'Ready in 30 Fast Way, Batch 2024',
    'Dec 25 18:28:11 k8s-ingress nginx[4412]: GET / 200',
    'Dec 25 18:28:11 edge-auth-04 sshd[12]: ok',
    'Dec 25 18:28:11 nginx-ingress-controller-7d9f8c6b5-x92kp nginx[1]: ok',
    'host=k8s-ingress device=lobby-tablet-3',
    'build_sha=4532015500008819 status=ok',
    'cn=Domain Admins,ou=Groups,dc=example',
    'cn=config,dc=example',
    'moved 12 files to 3 New Places',
    'UPDATE users SET plan = 3 WHERE id = 7',
    "<Task pending name='Task-12' coro=<sync() running>>",
    'requested by Customer Success Team',
    'started\n{"server":"envoy","version":"23.0.0.9","rows_scanned":999001112}',
    'const re = /\\d+\\.\\d+/g; msg = "line1\\nline2\\tEnd";',
    'GET /search?q=red%20shoes&page=2&sort=price%2Casc HTTP/1.1',
  ])('keeps %j', (text) => {
    expect(mask(text)).toBe(text);
  });
});
