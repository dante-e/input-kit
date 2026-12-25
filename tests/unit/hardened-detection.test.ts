import { describe, expect, it } from 'vitest';
import { createSource } from '../../src/core/input.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules } from '../../src/core/review.ts';
import type { PipelineResult } from '../../src/core/types.ts';

function run(
  content: string,
  options: { name?: string; experimentalMl?: boolean } = {},
): PipelineResult {
  return runPipeline({
    revision: 1,
    sources: [
      createSource({
        id: 's1',
        name: options.name ?? 'in.log',
        content,
        origin: 'paste',
      }),
    ],
    rules: createEmptyReviewRules(),
    cleanup: createDefaultCleanupOptions(),
    outputFormat: 'plain',
    replacementMap: createEmptyReplacementMap(),
    experimentalMl: options.experimentalMl ?? true,
  });
}

describe('live-tested regression inputs', () => {
  it('handles escaped JSON SIN, full street address, and preserves K8s pod_name', () => {
    const input = JSON.stringify({
      kubernetes: {
        pod_name: 'hybris-storefront-7d9f8c6b5-x92kp',
        namespace: 'prod-commerce',
        host_ip: '10.240.12.88',
      },
      log: '2026-12-25 21:48:12,408 ERROR Payment gateway rejected payload: "{\\"customer\\":{\\"name\\":\\"Mei-Ling Zhou\\",\\"sin\\":\\"046-454-286\\",\\"phone\\":\\"+1 (416) 555-0198\\"},\\"billingAddress\\":\\"118 Queen St W, Toronto, ON M5H 2N2\\"}"',
    });
    const out = run(input, { name: 'event.json' }).outputText;
    expect(out).toContain('hybris-storefront-7d9f8c6b5-x92kp');
    expect(out).not.toContain('046-454-286');
    expect(out).not.toContain('Mei-Ling');
    expect(out).not.toContain('Toronto');
    expect(out).not.toContain('M5H 2N2');
    expect(out).toContain('SIN_1');
    expect(out).toContain('ADDRESS_1');
    expect(() => JSON.parse(out)).not.toThrow();
  });

  it('masks Base64 JSON with trailing == padding and double/triple URL-encoded query params', () => {
    const line1 =
      '203.0.113.91 - - [25/Dec/2026:21:48:15 +0000] "GET /api/v2/profile/reset?email=marc.antoine.roy%40example.org&dob=1988-07-19&redirect=%2Faccount%3Fname%3DMarc-Antoine%2520Roy HTTP/1.1" 302 0 "-" "Mozilla/5.0" auth_hint="eyJzdWIiOiJ1c2VyLTg4MjEiLCJlbWFpbCI6Im1hcmMuYW50b2luZS5yb3lAZXhhbXBsZS5vcmcifQ=="';
    const out1 = run(line1).outputText;
    expect(out1).not.toContain('Marc-Antoine');
    expect(out1).not.toContain('eyJzdWI');
    expect(out1).not.toContain('=="');

    const line2 =
      'java.lang.IllegalArgumentException: Invalid passport format for payload: eyJwYXNzcG9ydCI6IkdBNTgyOTExIiwiZG9iIjoiMTk5MS0xMS0wMyIsImFkZHJlc3MiOiI3NCBFbG0gQXZlLCBBamF4LCBPTiBMMVQgMVo5In0=';
    const out2 = run(line2).outputText;
    expect(out2).toContain('PAYLOAD_1');
    expect(out2).not.toContain('eyJwYXNzcG9yd');

    const tripleUrl =
      'GET /auth?redirect=https%25253A%25252F%25252Fapp.example.com%25252Fcb%25253Fpassword%25253DHunter2%2525219%252526email%25253Dbob%25252540corp.io HTTP/1.1';
    const out3 = run(tripleUrl).outputText;
    expect(out3).not.toContain('Hunter2');
    expect(out3).not.toContain('bob%25252540corp.io');
    expect(out3).not.toContain('%HOST_1');
    expect(out3).toContain('%25252FHOST_1');
  });

  it('masks JSON user address as a single ADDRESS label and preserves payment last4', () => {
    const input = JSON.stringify({
      user: {
        full_name: 'Elena Vance',
        email: 'elena@example.com',
        address: '118 Queen St W, Toronto, ON M5H 2N2',
      },
      payment: { last4: '8819' },
    });
    const out = run(input, { name: 'billing.json' }).outputText;
    expect(out).toContain('"address":"ADDRESS_1"');
    expect(out).toContain('"last4":"8819"');
  });

  it('handles embedded JSON CSV, \\uXXXX-escaped SQL emails, RFC 2047 MIME names, greetings, and prose street addresses', () => {
    const input = [
      '2026-12-25T17:45:01.102Z [trace_id=9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c] WARN gateway-proxy: GET /v2/redirect?target=https%253A%252F%252Fportal.example.org%252Freset%253Femail%253Dzo%2525C3%2525AB.m%2525C3%2525BCller%252540example.org%2526sin%253D000-000-000 HTTP/1.1 302 client_ip="2001:db8:85a3::8a2e:370:7334" x_forwarded_for="198.51.100.14, 10.0.4.22"',
      'Dec 25 17:45:02 edge-auth-04 pam_oidc[9124]: token_exchange failed payload="eyJzdWIiOiJ1c3JfOTkxMiIsIm5hbWUiOiLkvZPmlofpm4UgKFNvZmlhIENoZW4pIiwicGhvbmUiOiIrMSAoNDE2KSA1NTUtMDE5OSIsImRvYiI6IjE5OTAtMDUtMTQifQ==" build_sha="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"',
      '{"ts":"2026-12-25T17:45:03.889Z","svc":"kyc-worker","span":"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01","meta":{"retry":2,"batch_csv":"id,applicant,postal,sin,note\\n101,\\"O\'Connor, Séamus\\",M5V 2T6,000-000-001,\\"alt phone: 647.555.0182\\"\\n102,\\"García-López, María\\",90210-1234,000-000-002,\\"acct# 4532015112830366\\""},"metrics":{"p99_ms":416.5550199,"rows_scanned":999001112,"err_code":"ERR-416-555-0100"}}',
      '2026-12-25T17:45:04.410Z ERROR db-query-auditor: slow_sql="SELECT u.id, u.full_name, u.tax_id FROM users u WHERE u.email = \'hans.j\\u00f6rgensen@example.invalid\' AND u.ssn_hash != \'5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8\' /* req_by: +1-905-555-0177 */" duration_ms=1842.55',
      '2026-12-25T17:45:05.004Z DEBUG mailer-queue: raw_mime="From: support@example.org\\r\\nTo: =?UTF-8?B?SmVhbi1MdWMgUGljYXJk?= <jl.picard@example.net>\\r\\nX-Originating-IP: [203.0.113.88]\\r\\n\\r\\nHi Jean-Luc, your shipment to 742 Evergreen Terrace, Apt 4B, Springfield, ON N0L 1J0 is confirmed. Card ending 4242."',
    ].join('\n\n');
    const out = run(input).outputText;
    for (const leaked of [
      "O'Connor",
      'Séamus',
      'M5V 2T6',
      '000-000-001',
      'García-López',
      '90210-1234',
      '000-000-002',
      'hans.j',
      'SmVhbi1MdWMgUGljYXJk',
      'Jean-Luc',
      '742 Evergreen Terrace',
      'N0L 1J0',
    ]) {
      expect(out, leaked).not.toContain(leaked);
    }
    expect(out).toContain("u.email = 'EMAIL_2'");
    expect(out).toContain('To: NAME_3 <EMAIL_4>');
    expect(out).toContain('Hi NAME_4, your shipment to ADDRESS_1 is confirmed. Card ending 4242.');
    expect(out).toContain('build_sha="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"');
    expect(out).toContain('"err_code":"ERR-416-555-0100"');
  });
});

describe('financial, healthcare & global PII detection', () => {
  it('masks spaced, hyphenated, and lowercase mod-97 IBANs while keeping invalid IBANs', () => {
    const out = run(
      'iban1=DE89 3704 0044 0532 0130 00 iban2=DE89-3704-0044-0532-0130-00 iban3=de89370400440532013000 bad=DE89370400440532013001',
      { experimentalMl: false },
    ).outputText;
    expect(out).toBe('iban1=IBAN_1 iban2=IBAN_1 iban3=IBAN_1 bad=DE89370400440532013001');
  });

  it('masks PCI Track 1/2, dot-grouped cards, prose CVV, UK NINO, ITIN, and global national IDs', () => {
    const text = [
      'track1="%B4111111111111111^DOE/JOHN^26121010000012345?" track2=";4111111111111111=26121010000012345?"',
      'num1="4111.1111.1111.1111" sec_code=994',
      'Customer gave CVV 847 for card ending 4242.',
      'nino=QQ 12 34 56 C itin=912-74-8821 ca_sin=046-454-286',
      'cpf=529.982.247-25 aadhaar=234123412346 nhs=943 476 5919 ohip=1234-567-897 AB',
      'npi=1234567893 dea=AB1234563 aba=021000021',
    ].join('\n');
    const out = run(text, { experimentalMl: false }).outputText;
    for (const secret of [
      '4111111111111111',
      'DOE/JOHN',
      '4111.1111.1111.1111',
      '994',
      '847',
      'QQ 12 34 56 C',
      '912-74-8821',
      '046-454-286',
      '529.982.247-25',
      '234123412346',
      '943 476 5919',
      '1234-567-897 AB',
      '1234567893',
      'AB1234563',
      '021000021',
    ]) {
      expect(out, secret).not.toContain(secret);
    }
  });

  it('masks HL7 v2 (including ~ MRN repetitions), FHIR R4 JSON, ISO 20022 XML without corrupting tags, SWIFT MT103, and multi-recipient email display names', () => {
    const hl7 =
      'PID|1||MRN111^^^H^MR~MRN222^^^H^MR||DOE^JANE^A||19840312|F|||123 MAIN ST^^TORONTO^ON^M5H2N2||555-867-5309';
    const hl7Out = run(hl7, { experimentalMl: false }).outputText;
    expect(hl7Out).not.toContain('MRN111');
    expect(hl7Out).not.toContain('MRN222');
    expect(hl7Out).not.toContain('DOE^JANE^A');
    expect(hl7Out).not.toContain('19840312');
    expect(hl7Out).not.toContain('123 MAIN ST');

    const fhir = JSON.stringify({
      resourceType: 'Patient',
      name: [{ family: 'Vanderbilt', given: ['Claire'] }],
      birthDate: '1974-08-22',
      address: [{ text: '900 Medical Center Dr, Suite 400', postalCode: '62704' }],
      routing_number: '021000021',
    });
    const fhirRes = run(fhir, { name: 'patient.json', experimentalMl: false });
    expect(fhirRes.outputText).not.toContain('Vanderbilt');
    expect(fhirRes.outputText).not.toContain('1974-08-22');
    expect(fhirRes.outputText).not.toContain('900 Medical Center');
    expect(fhirRes.outputText).not.toContain('021000021');
    expect(fhirRes.summary.unresolvedCount).toBe(0);

    const sepa = '<TxDtls><Nm>Hans Müller</Nm><BldgNb>112</BldgNb><PstCd>10117</PstCd></TxDtls>';
    const sepaOut = run(sepa).outputText;
    expect(sepaOut).toContain('<TxDtls>');
    expect(sepaOut).toContain('<BldgNb>');
    expect(sepaOut).not.toContain('Hans Müller');
    expect(sepaOut).not.toContain('10117');

    const mail =
      'From: GitHub Actions <noreply@github.com>\nTo: "Alice Smith" <alice@example.com>, Bob Jones <bob@example.org>';
    const mailOut = run(mail, { experimentalMl: false }).outputText;
    expect(mailOut).toContain('GitHub Actions');
    expect(mailOut).not.toContain('Alice Smith');
    expect(mailOut).not.toContain('Bob Jones');
  });
});

describe('databases, structured formats, protocols & cloud rules', () => {
  it('masks SQL/ORM/Redis/CSV/YAML/K8s/PHP/multipart/pgpass/Vault/Terraform/GHA secrets cleanly', () => {
    const samples: Array<[string, string, string[]]> = [
      [
        'PG DETAIL params & Key',
        "LOG: execute <unnamed>: SELECT id FROM users WHERE email = $1 AND password = $2\nDETAIL: parameters: $1 = 'amira@acme.co', $2 = 'Str0ng!Pass#99'\nDETAIL: Key (email, password)=(elena@northstar.io, PgDetail!Pass99) already exists.",
        ['Str0ng!Pass#99', 'PgDetail!Pass99'],
      ],
      [
        'SQLAlchemy batch + multiline Hibernate + Prisma SELECT',
        "INSERT INTO u (user, password) VALUES (%s, %s)\n[('alice', 'Tuple1!9'), ('bob', 'Tuple2!9')]\nHibernate: UPDATE users\nSET password=?\nWHERE email=?\nTRACE binding parameter [1] as [VARCHAR] - [MultiHibPass!9]\nprisma:query SELECT * FROM \"User\" WHERE password = $1 /* params: [\"PrismaSelPw!99\"] */",
        ['Tuple1!9', 'Tuple2!9', 'MultiHibPass!9', 'PrismaSelPw!99'],
      ],
      [
        'Redis MONITOR quoted CONFIG/AUTH + mysqli_connect + AES_DECRYPT',
        '1766692611 [0 10.14.2.89:49102] "CONFIG" "SET" "requirepass" "N3wR3qPass!88"\nmysqli_connect(\'db.internal\', \'wp\', \'Wp!MySQL#2026zQ\', \'wp\')\nSELECT AES_DECRYPT(ssn, \'EncKey!99xK2mP7q\') FROM t;',
        ['N3wR3qPass!88', 'Wp!MySQL#2026zQ', 'EncKey!99xK2mP7q'],
      ],
      [
        'Terraform diffs with sensitive/null/known LHS + GitHub Actions add-mask + .pgpass + .git-credentials',
        '~ api_key = (sensitive value) -> "TfSecretAdded9988"\n~ api_key = (known after apply) -> "TfKnownAdded9988"\n::add-mask::super_secret_ci_val_99887766\ndb.internal.example:5432:appdb:appuser:PgPass!99\nhttps://pat:AzDevOps!Pat#998877@dev.azure.com',
        ['TfSecretAdded9988', 'TfKnownAdded9988', 'super_secret_ci_val_99887766', 'PgPass!99', 'AzDevOps!Pat#998877'],
      ],
      [
        'Auth headers (OAuth, Stripe-Signature), IMAP literal, LDIF folding, Spring Actuator, 2-level JSON, HTML entities',
        'Authorization: OAuth oauth_consumer_key="dpf43f3p2l4k3l03", oauth_token="nnch734d00sl2jdk"\nStripe-Signature: t=1766692000,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd\na001 LOGIN alice {12}\nImapLitPass!\nuserPassword:: e1NTSEF9YWJj\n ZGVmZ2hp\n<div data-config=\'{&quot;db_password&quot;:&quot;HtmlPass!99&quot;}\'>&lt;input name=&apos;password&apos; value=&apos;AttrPass!99&apos;&gt;</div>',
        ['dpf43f3p2l4k3l03', 'nnch734d00sl2jdk', '5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd', 'ImapLitPass!', 'ZGVmZ2hp', 'HtmlPass!99', 'AttrPass!99'],
      ],
      [
        'GKE node/IPv4 + HAProxy unbracketed IPv6:port + provider keys',
        'Node: gke-prod-pool-1-a9c8b7d6/10.128.0.44\n2001:db8:1234:5678::9:51234\nsbp_1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b\nlin_api_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd\nUnseal Key 1: x9K2mP7qR4vW1zN8bL5jH3fD6sA0gC2eT9uY4iO7pK1m',
        ['10.128.0.44', '2001:db8:1234:5678::9', 'sbp_1a2b3c4d', 'lin_api_AbCd', 'x9K2mP7qR4vW'],
      ],
    ];

    for (const [label, input, secrets] of samples) {
      const out = run(input, { experimentalMl: false }).outputText;
      for (const secret of secrets) {
        expect(out, `${label}: ${secret}`).not.toContain(secret);
      }
    }
  });

  it('scopes K8s kind: Secret per YAML document and preserves benign traps', () => {
    const multiDoc = [
      'apiVersion: v1',
      'kind: Secret',
      'data:',
      '  api_token: "dGVzdDEyMzQ=" # prod comment',
      '---',
      'apiVersion: v1',
      'kind: ConfigMap',
      'data:',
      '  LOG_LEVEL: info',
      '  APP_MODE: production',
    ].join('\n');
    const yamlOut = run(multiDoc, { name: 'k8s.yaml' }).outputText;
    expect(yamlOut).not.toContain('dGVzdDEyMzQ=');
    expect(yamlOut).toContain('# prod comment');
    expect(yamlOut).toContain('LOG_LEVEL: info');
    expect(yamlOut).toContain('APP_MODE: production');

    const benign = [
      'cursor=eyJwYWdlIjoxLCJsaW1pdCI6MjAsInNvcnQiOiJhc2MiLCJmaWx0ZXIiOiJhY3RpdmUifQ==',
      'Cookie: session="a;b=c"; theme=dark; lang=en-US; tz=UTC; currency=USD; sidebar=collapsed; inside=true',
      'Stripe-Signature: t=1766692000,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd',
      'ERROR 1045: Access denied (using password: NO)',
      'type User { password: String! }',
      'existingSecret: prod-db-credentials',
      'secret_arn: arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbCdEf',
      'password: 32 bytes',
      'pk_live_51AbCdEfGhIjKlMnOpQrStUvWxYz012345678901234567890',
      'AWS_SECRET_ACCESS_KEY: ${{ secrets.AWS_SECRET_ACCESS_KEY }}',
      'var ErrInvalidPassword = errors.New("invalid password")',
      'pub fn hash_password(password: &str) -> String',
      'password = random_password.db.result',
      'apiVersion: networking.k8s.io/v1',
      'Bundle ID: com.acme.mobile.app',
      'INFO redis-adapter AUTH attempt succeeded for tenant',
      'dist/assets/app.js 142.3 kB heap_used=142.3MB mem=1Gi icd10=J18.9 sg-0a1b2c3d4e5f67890',
    ].join('\n');
    const out = run(benign).outputText;
    for (const keep of [
      'eyJwYWdlIjoxLCJsaW1pdCI6MjAsInNvcnQiOiJhc2MiLCJmaWx0ZXIiOiJhY3RpdmUifQ==',
      'theme=dark',
      'lang=en-US',
      'tz=UTC',
      'currency=USD',
      'sidebar=collapsed',
      'inside=true',
      't=1766692000',
      'using password: NO',
      'password: String!',
      'existingSecret: prod-db-credentials',
      'arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbCdEf',
      'password: 32 bytes',
      'pk_live_51AbCdEfGhIjKlMnOpQrStUvWxYz012345678901234567890',
      '${{ secrets.AWS_SECRET_ACCESS_KEY }}',
      'errors.New("invalid password")',
      'password: &str',
      'random_password.db.result',
      'networking.k8s.io/v1',
      'com.acme.mobile.app',
      'AUTH attempt succeeded',
      '142.3 kB',
      '142.3MB',
      '1Gi',
      'J18.9',
      'sg-0a1b2c3d4e5f67890',
    ]) {
      expect(out, keep).toContain(keep);
    }
    expect(out).not.toContain('a;b=c');
    expect(out).not.toContain('5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd');
  });

  it('stays fast on pathological repeated inputs (ReDoS/O(n^2) guards)', () => {
    for (const content of [
      'password:'.repeat(5500),
      '&quot;'.repeat(8500),
      'Content-Disposition: form-data; name=password\n\n'.repeat(1100),
    ]) {
      const t0 = performance.now();
      run(content);
      expect(performance.now() - t0).toBeLessThan(500);
    }
  });
});
