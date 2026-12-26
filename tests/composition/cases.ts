/**
 * Nests every payload in every pair or triple of wrappers. Each wrapper also encodes the
 * needles, so a value that stays visible in any encoding counts as a leak.
 */
import { gzipSync } from 'node:zlib';

export interface Case {
  name: string;
  text: string;
  /** Must not be in the output */
  leaks: string[];
  /** Must stay in the output */
  keeps: string[];
}

const JSON_PERSON = {
  customer: { name: 'Priya Raghunathan', email: 'priya.r@example.org', phone: '+1 416-555-0147' },
  password: 'hV7!pq2LmZ', region: 'ca-central-1', retries: 3,
};

export const PAYLOADS: Case[] = [
  {
    name: 'json', text: JSON.stringify(JSON_PERSON),
    leaks: ['Raghunathan', 'priya.r@example.org', '416-555-0147', 'hV7!pq2LmZ'], keeps: ['ca-central-1', 'retries'],
  },
  {
    name: 'json-unicode', text: '{"user":{"full_name":"Bj\\u00f6rn S\\u00f8rensen","sin":"046-454-286"},"status":"declined"}',
    leaks: ['rn S\\u00f8rensen', '046-454-286'], keeps: ['declined'],
  },
  {
    name: 'csv', text: 'id,full_name,postal,sin,status\n101,"O\'Connor, Maeve",M5V 2T6,046-454-286,active\n102,Tomasz Wisniewski,L1T 1Z9,130-692-544,closed',
    leaks: ['Connor', 'Maeve', 'M5V 2T6', '046-454-286', 'Wisniewski', '130-692-544'], keeps: ['active', 'closed'],
  },
  {
    name: 'mime', text: 'From: support@example.org\r\nTo: Anneliese Kowalczyk <a.kowalczyk@example.net>\r\nSubject: Shipping update\r\n\r\nHi Anneliese, your parcel to 742 Evergreen Terrace, Springfield, ON N0L 1J0 has shipped.',
    leaks: ['Kowalczyk', 'a.kowalczyk@example.net', 'Anneliese', 'Evergreen'], keeps: ['Shipping update', 'has shipped'],
  },
  {
    name: 'sql', text: "UPDATE users SET password = 'Tr0ub4dor&3x' WHERE email = 'lena.fischer@example.com' AND phone = '+49 30 5550 1234'",
    leaks: ['ub4dor', 'lena.fischer@example.com', '5550 1234'], keeps: ['UPDATE users'],
  },
  {
    name: 'env', text: 'DB_HOST=localhost\nDB_PASSWORD=s3cr3t-Pa55phrase\nLOG_LEVEL=debug\nAWS_SECRET_ACCESS_KEY=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY',
    leaks: ['Pa55phrase', 'wJalrXUtnFEMI'], keeps: ['LOG_LEVEL', 'debug'],
  },
  {
    name: 'http', text: 'POST /login HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer 9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c\r\nCookie: session=Zk93mQ81xPq7; theme=dark\r\n\r\nuser=mreyes&password=Quetzal77!',
    leaks: ['9f8a7b6c5d4e3f2a', 'Zk93mQ81xPq7', 'Quetzal77'], keeps: ['POST /login', 'dark'],
  },
  {
    name: 'xml', text: '<Order><CustomerName>Ibrahim Al-Sayegh</CustomerName><Card>4532015112830366</Card><Status>FAILED</Status></Order>',
    leaks: ['Al-Sayegh', '4532015112830366'], keeps: ['FAILED'],
  },
  {
    name: 'yaml', text: 'env: staging\nsmtp:\n  username: mailer\n  password: "k9#Lm2@vQx"\ncontact:\n  name: Chiara Bellandi\n  email: chiara@example.it',
    leaks: ['Lm2@vQx', 'Bellandi', 'chiara@example.it'], keeps: ['staging'],
  },
  {
    name: 'ldap', text: 'bind failed dn="cn=Priya Venkataraman,ou=Finance,dc=corp,dc=example" group="cn=Domain Admins,ou=Groups,dc=corp"',
    leaks: ['Priya', 'Venkataraman'], keeps: ['ou=Finance', 'Domain Admins'],
  },
  {
    name: 'prose', text: 'Card 4000-0012-3456-7890 declined for Amina El-Mansouri (DOB: 1988-11-03). Rent 221B Baker St, Apt 2 - ref 88419204',
    leaks: ['4000', '0012', 'Mansouri', '1988-11-03', 'Baker'], keeps: ['declined'],
  },
];

export const BENIGN: Case[] = [
  ['health', '{"status":"ok","uptime_s":86400,"version":"2.14.1","build_sha":"e3b0c44298fc1c149afbf4c8996fb924"}', ['ok', '86400', '2.14.1']],
  ['metrics', 'id,metric,value\n1,p99_ms,416.55\n2,rows_scanned,999001112', ['p99_ms', '416.55', '999001112']],
  ['sql', "SELECT id, total FROM orders WHERE status = 'shipped' ORDER BY created_at DESC LIMIT 50", ['shipped', 'created_at']],
  ['error', 'TypeError: Cannot read properties of undefined (reading "length")\n    at render (/app/src/view.js:42:17)', ['TypeError', 'undefined', 'length']],
  ['config', 'max_tokens: 4096\ntheme: dark\nfeature:\n  password_reset_enabled: true', ['4096', 'dark', 'true']],
].map(([name, text, keeps]) => ({ name: `benign-${name}`, text, leaks: [], keeps }) as Case);

type Encode = (s: string) => string;
interface Wrapper {
  name: string;
  /** Encodes characters one by one, so an encoded needle is part of the encoded text */
  encode?: Encode;
  /** Encodes the text as a block */
  block?: Encode;
  frame: Encode;
}

const jsonEscape: Encode = (s) => JSON.stringify(s).slice(1, -1);
const asciiEscape: Encode = (s) => jsonEscape(s).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const html: Encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const qp: Encode = (s) => [...new TextEncoder().encode(s)]
  .map((b) => (b === 61 || b > 126 ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b))).join('');
const b64: Encode = (s) => Buffer.from(s).toString('base64');

export const WRAPPERS: Wrapper[] = [
  { name: 'log-line', frame: (s) => `2026-12-25T17:45:01Z ERROR worker-3 request failed payload=${s} attempt=2` },
  { name: 'log-quoted', encode: jsonEscape, frame: (s) => `2026-12-25T17:45:01Z WARN svc=billing body="${s}" duration_ms=1842` },
  { name: 'jsonl', encode: jsonEscape, frame: (s) => `starting worker\n{"ts":"2026-12-25T17:45:03Z","svc":"kyc-worker","message":"${s}","rows":12}\nworker done` },
  { name: 'json-ascii', encode: asciiEscape, frame: (s) => `{"level":"info","event":{"raw":"${s}"},"code":200}` },
  { name: 'url', encode: encodeURIComponent, frame: (s) => `GET /v2/callback?state=ok&data=${s} HTTP/1.1` },
  { name: 'html', encode: html, frame: (s) => `<pre class="dump">${s}</pre>` },
  { name: 'qp', encode: qp, frame: (s) => `Content-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: quoted-printable\n\n${s}` },
  { name: 'b64', block: b64, frame: (s) => `decoded message data=${s} ok` },
  { name: 'gzip', block: (s) => gzipSync(s).toString('base64'), frame: (s) => `blob: ${s}` },
  { name: 'hex', block: (s) => Buffer.from(s).toString('hex'), frame: (s) => `raw bytes 0x${s} end` },
  { name: 'k8s', encode: jsonEscape, frame: (s) => `{"log":"${s}\\n","stream":"stderr","time":"2026-12-25T21:48:12.409Z"}` },
  { name: 'python', encode: (s) => jsonEscape(s).replace(/\\"/g, '"').replace(/'/g, "\\'"), frame: (s) => `ValueError: could not parse b'${s}'` },
];

export function wrap(c: Case, w: Wrapper): Case {
  const encode = w.encode ?? ((s: string) => s);
  if (w.block) {
    const token = w.block(c.text);
    const at = Math.max(0, (token.length >> 1) - 8);
    // The whole token is masked, or left as it is when nothing in it is sensitive.
    return {
      name: `${c.name} < ${w.name}`, text: w.frame(token),
      leaks: c.leaks.length ? [token.slice(at, at + 16)] : [], keeps: c.leaks.length ? [] : [token.slice(at, at + 16)],
    };
  }
  return { name: `${c.name} < ${w.name}`, text: w.frame(encode(c.text)), leaks: c.leaks.map(encode), keeps: c.keeps.map(encode) };
}

export function composedCases(depth: number): Case[] {
  let level = [...PAYLOADS, ...BENIGN];
  const all = [...level];
  for (let d = 0; d < depth; d++) {
    level = level.flatMap((c) => WRAPPERS.map((w) => wrap(c, w)));
    all.push(...level);
  }
  return all;
}
