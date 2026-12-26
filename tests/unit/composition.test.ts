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

describe('commands and links', () => {
  it.each([
    "mysqladmin -uroot -p'Tuna77river!' status",
    'mongodump --db shop -u ines -p Tuna77river',
    'sqlcmd -S db1 -U sa -P Tuna77river -Q "select 1"',
    'sqlplus scott/Tuna77river@ORCL',
    'smbclient //files/share -U ines%Tuna77river',
    'keytool -list -storepass Tuna77river -keystore a.jks',
    '7z x -pTuna77river a.7z',
    'unzip -P Tuna77river a.zip',
    "echo 'Tuna77river' | sudo -S ls",
    "chpasswd <<< 'ines:Tuna77river'",
    'GET /outlet/cart;jsessionid=Tuna77river1B853 HTTP/1.1',
    'GET /cart?PHPSESSID=Tuna77river1B853&page=2 HTTP/1.1',
  ])('hides the secret in %j', (text) => {
    expect(mask(text)).not.toContain('Tuna77river');
  });

  it('hides booking codes and names without capitals', () => {
    expect(mask('PNR: Q4ZT8L rebooked')).toBe('PNR: BOOKING_1 rebooked');
    expect(mask('{"familyName":"渡辺","title":"設定"}')).toBe('{"familyName":"NAME_1","title":"設定"}');
    expect(mask('PNR lookup failed')).toBe('PNR lookup failed');
  });

  it('hides a name in a link', () => {
    expect(mask('GET /people?find=Odalys+Brancaforte&page=2')).toBe('GET /people?find=NAME_1&page=2');
  });

  it.each([
    'ssh -p 2222 web1',
    'mkdir -p build/output',
    'mongo --port 27017 shop',
    'unzip -o a.zip -d out',
    'GET /reports?sort=session HTTP/1.1',
    'GET /shop?q=Summer+Dresses&page=2 HTTP/1.1',
  ])('keeps %j', (text) => {
    expect(mask(text)).toBe(text);
  });
});

describe('accounts in quotes, SAP files and postal codes', () => {
  it.each([
    `*3 user "mvandal": password mismatch`,
    '550 User <mvandal> unknown',
    `failed for user 'mvandal': not found`,
    String.raw`{"error":"login \"mvandal\" rejected"}`,
  ])('hides the account in %j', (text) => {
    expect(mask(text)).not.toContain('mvandal');
  });

  it.each(['user "root": password mismatch', 'usage: login <name>', 'Chrome/143.0.0.0 Safari/537.36', '{"user":{"id":1}}'])(
    'keeps %j', (text) => expect(mask(text)).toBe(text),
  );

  it('hides the address that a proxy connected to', () => {
    expect(mask('TCP_TUNNEL/200 HIER_DIRECT/203.0.113.61 -')).toBe('TCP_TUNNEL/200 HIER_DIRECT/IP_1 -');
  });

  it('reads the columns of an SAP Commerce import file', () => {
    const out = mask(
      'INSERT_UPDATE Address;&addrId;owner(Customer.uid)[unique=true];streetname[unique=true];streetnumber;postalcode;town;country(isocode)\n' +
      ';addr1;x@corp.example;Tulpanvej;14;4600;Køge;DK',
    );
    expect(out).toMatch(/;EMAIL_1;ADDRESS_1;ADDRESS_2;POSTAL_1;CITY_1;DK$/);
    const products = 'INSERT_UPDATE Product;code[unique=true];name[lang=en];unit(code)\n;88121;Blue Shirt;pieces';
    expect(mask(products)).toBe(products);
  });

  it('hides the address in an SAP record, and nothing after it', () => {
    expect(mask('STRAS=Calle Mayor 8 PSTLZ=28013 ORT01=Madrid LAND1=ES')).toBe('STRAS=ADDRESS_1 PSTLZ=ADDRESS_2 ORT01=ADDRESS_3 LAND1=ES');
  });

  it('hides a postal code with a space', () => {
    expect(mask('postal_code=114 55 amount=59.00')).toBe('postal_code=POSTAL_1 amount=59.00');
  });

  it('keeps a table of cities without people', () => {
    const table = 'city,population,area\nMadrid,3300000,604\nLahti,120000,517';
    expect(mask(table)).toBe(table);
  });

  it('hides the user in a login message, and keeps ordinary words', () => {
    expect(mask('pam_unix(passwd:chauthtok): password changed for jdoe')).toBe('pam_unix(passwd:chauthtok): password changed for USER_1');
    expect(mask('password changed for security reasons')).toBe('password changed for security reasons');
    expect(mask('1470.95 [0 127.0.0.1:3940] "auth" "worker7" "tide-Walnut-88"')).toBe('1470.95 [0 127.0.0.1:3940] "auth" "USER_1" "PASSWORD_1"');
    expect(mask('1470.95 [0 127.0.0.1:3940] "get" "auth" "enabled"')).toBe('1470.95 [0 127.0.0.1:3940] "get" "auth" "enabled"');
    expect(mask('kubectl create secret generic db --from-literal=user=svc_reports')).toBe('kubectl create secret generic db --from-literal=user=USER_1');
    expect(mask('GET /en/register?firstName=Imogen&last_name=Thackeray&page=2')).toBe('GET /en/register?firstName=NAME_1&last_name=NAME_2&page=2');
    expect(mask('GET /en/users?sort=lastName&lastName=asc')).toBe('GET /en/users?sort=lastName&lastName=asc');
    const trace = 'traceparent=00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    expect(mask(trace)).toBe('traceparent=TRACE_1');
  });
});
