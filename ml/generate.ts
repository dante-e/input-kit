import type { Snippet } from './snippets.ts';

/** Optional training inputs. Never include the reserved test set here. */
export const TRAINING_LOGS = ['real-dev.txt', 'real-dev2.txt', 'real-check.txt', 'logs-train.txt'];

/** Small seeded random generator (mulberry32), so every run makes the same data. */
function makeRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const HEX = '0123456789abcdef';
const MIXED = LOWER + LOWER.toUpperCase() + DIGITS;

/** The Python trainer holds out every fifth snippet from this exact sequence. */
export const syntheticCorpus = () => generateSnippets(3500, 1);

export function generateSnippets(count: number, seed: number): Snippet[] {
  const random = makeRandom(seed);
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const chars = (alphabet: string, n: number) =>
    Array.from({ length: n }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
  const pad = (n: number) => String(n).padStart(2, '0');

  const cased = (words: string[]) => {
    const style = int(0, 2);
    if (style === 0) return words.join('_');
    if (style === 1) return words.join('-');
    return words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w)).join('');
  };
  const scope = () => pick(['merchant', 'partner', 'vendor', 'gateway', 'store', 'upstream', 'shipping', 'loyalty']);
  const time = () => `2026-${pad(int(1, 12))}-${pad(int(1, 28))}T${pad(int(0, 23))}:${pad(int(0, 59))}:${pad(int(0, 59))}Z`;

  const secret = (): [string, string] => [
    random() < 0.72
      ? cased([scope(), pick(['auth', 'session', 'signature', 'cred', 'nonce', 'salt'])])
      // Unfamiliar or neutral keys carrying real secrets/nonces/trace IDs
      : pick(['parent', 'span', 'correlation', 'cursor', 'verifier', 'challenge', '_wpnonce', 'encryption_salt', 'x_req_sig', 'csrf_val', 'wallet_seed']),
    pick([
      () => chars(MIXED, int(14, 40)),
      () => chars(HEX, pick([10, 16, 24, 32])),
      // Signatures and signed tokens are often made of parts joined by dots and dashes.
      () => Array.from({ length: int(2, 3) }, () => chars(MIXED, int(10, 24))).join(pick(['.', '-', '_'])),
    ])(),
  ];
  const identifier = (): [string, string] =>
    pick<() => [string, string]>([
      () => [cased([scope(), pick(['ref', 'no', 'acct', 'number', 'member', 'policy'])]), pick([chars(DIGITS, int(6, 12)), chars(LOWER + DIGITS, int(8, 14))])],
      () => [pick(['policy', 'account', 'customer', 'order', 'invoice', 'member']), chars(DIGITS, int(6, 10))],
      () => [pick(['customer', 'order', 'item', 'entity', 'target', 'charge', 'payout', 'intent', 'object', 'tenant', 'workspace', 'subscriber', 'wallet', 'bucket', 'instance']), `${pick(['cust', 'ord', 'usr', 'acct', 'sub', 'mbr', 'ch', 'pi', 'cus', 'in', 'evt', 'pm', 'tok', 'wlt', 'ten'])}_${chars(MIXED, int(5, 14))}`],
      () => [pick(['id', 'ref', 'event', 'trace', 'span', 'parent']), '01' + chars('0123456789ABCDEFGHJKMNPQRSTVWXYZ', 24)],
      // Leading-zero numeric IDs & banking codes under unfamiliar keys
      () => [pick(['mrn', 'routing', 'dossier', 'badge', 'record', 'folio', 'passport', 'license']), '00' + chars(DIGITS, int(6, 8))],
      () => [pick(['sortCode', 'sort_code', 'routing_code']), `${pad(int(10, 99))}-${pad(int(10, 99))}-${pad(int(10, 99))}`],
    ])();
  const harmless = (): [string, string] =>
    pick<() => [string, string]>([
      () => [pick(['commit', 'gitCommit', 'build_sha', 'checksum', 'etag']), chars(HEX, pick([8, 12, 40]))],
      () => [pick(['integrity', 'digest', 'sri']), `${pick(['sha256', 'sha384', 'sha512'])}-${chars(MIXED, int(20, 32))}`],
      () => [pick(['version', 'app_version', 'runtime', 'release']), pick([`v${int(0, 20)}.${int(0, 30)}.${int(0, 99)}`, `2026.${int(1, 12)}.${int(1, 28)}`, `v2026${pad(int(1, 12))}${pad(int(1, 28))}`])],
      () => [pick(['ts', 'createdAt', 'updated_at', 'date', 'timestamp']), pick([time(), `17${chars(DIGITS, 11)}`, `${pad(int(0, 23))}:${pad(int(0, 59))}:${pad(int(0, 59))}.${chars(DIGITS, 6)}`])],
      () => [pick(['code', 'errorCode', 'status']), `ERR_${pick(['TIMEOUT', 'LIMIT', 'RETRY'])}_${int(10, 599)}`],
      () => [pick(['duration', 'elapsed', 'latency']), `${int(100, 9999)}ms.p${int(50, 99)}`],
      () => [pick(['asset', 'chunk', 'file', 'images']), `${pick(['main', 'vendor', 'index', 'logo', 'thumb'])}${pick(['-', '_'])}${chars(MIXED, int(4, 8))}.${pick(['js', 'jpg', 'png', 'css'])}`],
      () => [pick(['size', 'bytes', 'offset', 'total', 'ttl', 'timeout', 'limit', 'tid', 'seq']), String(int(100000, 999999999999999))],
      () => [pick(['sample', 'ratio', 'threshold', 'width', 'height']), pick([`0.${chars(DIGITS, 6)}`, `${pick([1280, 1920, 2560])}x${pick([720, 1080, 1440])}`])],
      () => [pick(['cacheKey', 'sortKey', 'step']), `${pick(['user-list', 'page', 'report'])}-v${int(1, 90)}`],
      () => [pick(['region', 'host', 'zone']), `${pick(['us-east', 'eu-west', 'ap-south'])}-${int(1, 9)}`],
      // Harmless TitleCase JSON fields (products, titles, labels) so JSON TitleCase alone doesn't trigger false alarms
      () => [pick(['title', 'label', 'category', 'product', 'plan', 'summary', 'subject']), `${pick(['Blue', 'Red', 'Pro', 'Basic', 'Home', 'Annual', 'Monthly', 'Classic'])} ${pick(['Shirt', 'Plan', 'Office', 'Order', 'Report', 'Package', 'Tier', 'Jacket'])}`],
      // Harmless code/config identifiers: SCREAMING_SNAKE, camelCase, snake_case enum tokens
      () => [pick(['kind', 'event', 'action', 'type', 'payment_method', 'user_agent', 'mode']), pick([
        `${pick(['YARN', 'HTTP', 'AUTH', 'CACHE', 'TASK'])}_${pick(['AM', 'RM', 'IO', 'DB', 'RPC'])}_${pick(['TOKEN', 'CLIENT', 'LIMIT', 'STATE'])}`,
        `${pick(['update', 'create', 'fetch', 'sync', 'check'])}${pick(['Password', 'Profile', 'Gateway', 'Commerce', 'Session'])}`,
        `${pick(['pm', 'cfg', 'opt', 'ui'])}_${pick(['card', 'auth', 'join', 'subsc'])}_${pick(['visa', 'form', 'ref', 'login'])}`,
      ])],
    ])();

  // Short values are only scored next to a telling key, so both kinds need one.
  const shortSensitive = (): [string, string] =>
    pick<() => [string, string]>([
      () => [pick(['cvv', 'cvc', 'card_ccv', 'pin']), chars(DIGITS, int(3, 4))],
      () => [pick(['zip', 'postcode', 'postal_code', 'shippingZip']), chars(DIGITS, 5)],
      () => [pick(['expiry', 'cardExpires', 'expires']), `${pad(int(1, 12))}/${int(25, 34)}`],
      () => [pick(['order_id', 'customerNo', 'member', 'invoice_no']), chars(DIGITS, int(3, 5))],
    ])();
  const shortHarmless = (): [string, string] =>
    pick<() => [string, string]>([
      () => [pick(['page_no', 'retry_no', 'session_timeout', 'token_limit', 'key_length']), String(int(100, 4096))],
      // An important word beside a safe one: the amount is harmless, even if the order is not.
      () => [`${pick(['order', 'cart', 'invoice', 'account', 'card'])}_${pick(['total', 'fee', 'tax', 'amount', 'price'])}`, `${int(1, 900)}.${pad(int(0, 99))}`],
      () => [`${pick(['order', 'user', 'account', 'shipment'])}_${pick(['date', 'time', 'count', 'size'])}`, pick([`2026-${pad(int(1, 12))}-${pad(int(1, 28))}`, String(int(100, 99999))])],
    ])();

  // Names and logins. Some are ordinary words, so odd letters alone cannot decide.
  const part = () => pick(['ka', 'li', 'mo', 'ren', 'sha', 'tor', 'vi', 'del', 'ga', 'zu', 'ber', 'nor', 'fi', 'win', 'cho', 'ry', 'pa', 'stel', 'jo', 'han']);
  const firstName = () => pick([() => pick(['alice', 'marcus', 'priya', 'diego', 'yuki', 'fatima', 'oliver', 'hannah', 'samuel', 'chloe', 'leo', 'ruth', 'omar', 'grace']), () => part() + part()])();
  const lastName = () => pick([() => pick(['baker', 'nguyen', 'silva', 'schmidt', 'cooper', 'haddad', 'rossi', 'wright']), () => part() + part() + pick(['', 's', 'n', 'ski'])])();
  const login = () =>
    pick([
      firstName, lastName,
      () => firstName()[0]! + lastName(),
      () => `${firstName()}${pick(['.', '_', '-'])}${lastName()}`,
      () => pick(['falcon', 'pepper', 'admin', 'operator', 'backup', 'support', 'sunny', 'tester', 'root', 'webshop']),
    ])();
  const person = (): [string, string] =>
    pick<() => [string, string]>([
      () => [pick(['user', 'username', 'login', 'login_id', 'user_id', 'owner', 'customerName', 'account_owner', 'user_name', 'member', 'payer', 'assignee', 'handle', 'requester', 'approver']), login()],
      () => [pick(['first_name', 'firstName', 'given_name', 'lastName', 'last_name', 'surname']), title(pick([firstName, lastName])())],
      () => ['name', `${title(firstName())} ${title(lastName())}`],
      () => [pick(['line1', 'address1', 'street']), `${int(10, 9999)} ${title(part() + part())} ${pick(['Ave', 'St', 'Rd', 'Blvd', 'Ln'])}`],
      () => [pick(['city', 'shippingCity', 'billing_city']), pick([() => title(part() + part() + pick(['ton', 'ville', 'burg'])), () => chars(LOWER, int(8, 24))])()],
      () => [pick(['password', 'apiSecret', 'session', 'auth_token']), pick([() => chars(LOWER, int(8, 24)), login])()],
    ])();
  const notPerson = (): [string, string] => [
    pick(['user', 'owner', 'customer', 'login', 'session', 'username', 'user_status', 'user_role', 'owner_type', 'session_status']),
    pick(['null', 'none', 'unknown', 'undefined', 'true', 'false', 'active', 'disabled', 'enabled', 'valid', 'expired', 'default']),
  ];

  const field = (): { key: string; value: string; sensitive: boolean } => {
    const roll = random();
    const [key, value] =
      roll < 0.13 ? secret() : roll < 0.29 ? identifier() : roll < 0.36 ? shortSensitive() : roll < 0.42 ? shortHarmless() : roll < 0.52 ? person() : roll < 0.57 ? notPerson() : harmless();
    return { key, value, sensitive: roll < 0.36 || (roll >= 0.42 && roll < 0.52) };
  };

  // Long software names. Real logs are full of them, and they are harmless.
  const title = (w: string) => w[0]!.toUpperCase() + w.slice(1);
  const word = () => pick(['order', 'billing', 'search', 'report', 'mail', 'stock', 'invoice', 'client', 'session', 'export']);
  const softwareName = (): string =>
    pick([
      () => `${pick(['com.acme', 'org.example', 'io.shopworks', 'net.corelib'])}.${word()}.${pick(['v2', 'http11', 'jdbc4', 'oauth2', 'log4j2'])}.${pick(['core.', 'impl.', ''])}${title(word())}${pick(['Handler', 'Service', 'Factory', 'Listener'])}`,
      () => `/${pick(['static', 'assets', 'media/img', 'opt/app/lib', 'basic/authz_owner'])}/${word()}_${int(1, 40)}.${pick(['png', 'jpg', 'css', 'jar', 'html'])}`,
      () => `/${pick(['docs', 'guides', 'blog', 'linux'])}/${pick(['getting-started-with-oauth', 'doing-pxe-without-dhcp', 'join_form', 'require_login'])}`,
      () => `/${pick(['srv', 'usr/share', 'var/www'])}/${word()}-${int(1, 9)}.${int(0, 30)}/${word()}/${word()}.${pick(['rb', 'php', 'py', 'conf'])}`,
      () => `${pick(['Mozilla', 'Safari', 'Edge', 'okhttp', 'python-requests'])}/${int(1, 140)}.${int(0, 9)}${pick(['', `.${int(0, 9999)}.${int(0, 99)}`])}`,
    ])();
  // Paths that carry an ID are sensitive, so the model cannot learn "paths are safe".
  const pathWithId = (): string => {
    const id = pick([
      () => chars(HEX, 24),
      () => chars(DIGITS, int(6, 12)),
      () => chars(MIXED, int(16, 28)),
      () => `${pick(['ch', 'pi', 'cus', 'ord', 'inv', 'sub'])}_${chars(MIXED, int(10, 16))}`,
    ])();
    return `/${pick(['users', 'accounts', 'orders', 'members', 'charges', 'invoices', 'v2/events'])}/«${id}»${pick(['', '/edit', '/items'])}`;
  };
  // Values in plain sentences, with a word before them instead of a key.
  const sentence = (): string => {
    const token = pick([() => chars(MIXED, int(16, 40)), () => chars(HEX, pick([24, 32, 40])), () => chars(LOWER + DIGITS, int(10, 20))])();
    const number = chars(DIGITS, int(5, 12));
    return pick([
      `bad ${pick(['token', 'signature', 'session'])} «${token}» from client`,
      `${pick(['user', 'member', 'customer', 'account'])} «${pick([number, token])}» ${pick(['signed in', 'not found', 'updated'])}`,
      // An unexplained random value counts as sensitive: when unsure, flag it.
      `${pick(['rejected', 'received', 'got', 'expected'])} «${token}» from upstream`,
      `${pick(['task', 'batch', 'job'])}_${number}_${int(1000, 9999)} finished`,
      `worker-${int(1, 99)} ${pick(['picked up', 'finished', 'dropped'])} batch-${int(1000, 99999)}`,
      `built commit ${chars(HEX, pick([7, 12, 40]))} in ${int(1000, 99999)} ms`,
      `wrote ${int(100000, 9999999)} bytes to segment-${int(100, 9999)}`,
    ]);
  };
  // A login after "user", "for" or "by". The server name at the start of a syslog line stays readable.
  const personSentence = (): string => {
    const roll = random();
    if (roll < 0.22) {
      const host = `${pick(['ridgeway', 'prod-api', 'web', 'node', 'edge', 'db', 'app'])}-${pick(['a', 'b', 'east', 'west', '01', '12'])}${pick(['', `-${int(1, 20)}`])}`;
      const daemon = pick(['sshd', 'sudo', 'systemd', 'nginx', 'postgres', 'cron']);
      return `${pick(['Jan', 'Feb', 'Mar', 'Oct', 'Nov', 'Dec'])} ${int(1, 28)} ${pad(int(0, 23))}:${pad(int(0, 59))}:${pad(int(0, 59))} ${host} ${daemon}[${int(100, 39999)}]: ${pick([
        `Failed password for «${login()}» from «198.51.100.${int(1, 254)}» port ${int(1024, 65000)}`,
        `Accepted publickey for «${login()}» from «203.0.113.${int(1, 254)}»`,
        `session opened for user «${login()}» by root`,
        `reverse mapping checking getaddrinfo failed`,
      ])}`;
    }
    if (roll < 0.38) {
      return pick([
        `Failed authentication attempt for «${login()}» from «198.51.100.${int(1, 254)}»:${int(10000, 60000)}`,
        `Application started by «${login()}» in «/home/dev»/project`,
        `Default file system [${pick(['hdfs', 'redis', 'postgres', 'amqp', 'sftp'])}://${pick(['node', 'cluster', 'broker', 'db'])}-${chars(LOWER, 2)}-${int(10, 99)}:${pick([9000, 6379, 5432, 5672])}]`,
        `query=subsc_ref%253D${int(10, 99)}%2526user_ip%253D«203.0.113.${int(1, 254)}»&status=verified`,
      ]);
    }
    const who = `${pick(['user', 'User', 'member', 'customer', 'owner', 'login'])}`;
    const quote = pick(['', '', '"', "'"]);
    return random() < 0.55
      ? `${pick(['', 'failed password for ', 'session closed for ', 'rejected '])}${who} ${quote}«${login()}»${quote} ${pick(['signed in', 'not found', 'from 127.0.0.1', 'failed', 'was updated', '[retry]'])}`
      : `${who} ${pick(['not found', 'does not exist', 'is disabled', 'has no permissions', 'account locked', 'login failed', 'unknown', 'session expired', 'agent missing', 'role changed', 'id missing', 'preferences saved', 'cache warmed', 'details page opened', 'sync finished', 'lookup slow', 'import skipped'])}`;
  };
  // Letters that look random but are software names, beside ones that are not.
  const oddLine = (): string =>
    random() < 0.35
      ? `${pick(['got', 'received', 'using', 'rejected'])} «${chars(pick([LOWER, LOWER + LOWER.toUpperCase()]), int(12, 32))}»${pick([' from upstream', '', ''])}`
      : pick([
          `loaded ${pick(['HttpXmlRpcClient', 'xmlhttprequest', 'MySQLXADataSource', 'kubectl-proxy', 'jdbcTemplate', 'SSLHandshake', 'BCryptEncoder', 'libxmljs', 'pgsqlDriver', 'TLSRSACipher', 'WSDLParser', 'nginx-proxy', 'HTTPSConnection', 'rsyslogd-bridge'])} ${pick(['module', 'driver', 'class'])}`,
          `SUCCESS: ${pick(['Modifying', 'Specifying', 'Analyzing', 'Applying', 'Verifying', 'Notifying'])} the existing ${pick(['profile', 'record', 'session'])}`,
          `select u1_0.id,u1_0.username from user u1_0 join role r1_1 on r1_1.id=r1_0.role_id where u1_0.user_id=?`,
        ]);
  // Codes and IDs that belong to the software itself.
  const machineLine = (): string =>
    pick([
      () => `${pick(['ORA-', 'WFLY', 'KFK', 'CWWK', 'AP', 'MSG', 'JBAS', 'PLT', 'HHH'])}${String(int(1, 99999)).padStart(pick([5, 6]), '0')}: ${pick(['connection lost', 'retrying', 'config loaded'])}`,
      () => `org.hibernate.Version : HHH${String(int(100, 999)).padStart(6, '0')}: ${pick(['Using dialect', 'Initialized', 'Ready'])}`,
      () => `${pad(int(0, 23))}:${pad(int(0, 59))}:${pad(int(0, 59))}.${chars(DIGITS, 6)} [tid ${int(100000000000000, 149999999999999)}] 1726${chars(DIGITS, 15)} ready`,
      () => `${pick(['started', 'finished', 'waiting for', 'job', 'cancelled'])} ${pick(['job', 'task', 'batch', 'attempt', 'stage'])}_${chars(DIGITS, int(8, 13))}_${chars(DIGITS, 4)}`,
      () => `chain [com.acme.web.${pick(['Header', 'Session', 'Cache'])}Filter@${chars(HEX, int(7, 8))}, com.acme.web.LogFilter@${chars(HEX, 8)}]`,
      () => `com.acme.${pick(['UserService', 'OrderOwnerJob', 'LoginModule'])} : ${pick(['Starting', 'Ready', 'Warming'])} up with PID ${int(1000, 99999)}`,
    ])();
  const clutterLine = (): string => {
    if (random() < 0.2) return `${time()} INFO ${personSentence()}`;
    if (random() < 0.14) return `${time()} INFO ${oddLine()}`;
    if (random() < 0.15) return `${time()} WARN ${machineLine()}`;
    if (random() < 0.4) return `${time()} INFO ${sentence()}`;
    if (random() < 0.3) {
      const thread = pick([
        () => `${pick(['pool', 'worker', 'https-jsse', 'scheduler', 'grpc'])}-${int(1, 9)}-${pick(['thread', 'exec', 'task'])}-${int(1, 200)}`,
        () => `${pick(['http', 'ajp'])}-${pick(['nio', 'bio', 'apr'])}-${int(1000, 9999)}-exec-${int(1, 200)}`,
      ])();
      const place = `${pick(['Order', 'cart', 'Session', 'billing', 'main'])}${pick(['', 'Service', '_store'])}.${pick(['java', 'py', 'go', 'rb'])}:${int(10, 1200)}`;
      return pick([`${time()} [${thread}] INFO ${pick(['request done', 'cache warm', 'ready'])}`, `${time()} ERROR ${place} ${pick(['timed out', 'connection reset'])}`]);
    }
    const name = random() < 0.25 ? pathWithId() : softwareName();
    return pick([
      `${time()} INFO [main] ${name}: started`,
      `${time()} "GET ${name} HTTP/1.1" 200 ${int(100, 99999)}`,
      `    at ${name} (line ${int(1, 900)})`,
      `loaded ${name} and ${softwareName()}`,
    ]);
  };

  return Array.from({ length: count }, (_, i) => {
    const mark = (f: { value: string; sensitive: boolean }) => (f.sensitive ? `«${f.value}»` : f.value);
    if (random() < 0.4) {
      const fields = Array.from({ length: int(3, 8) }, field);
      return { name: `gen-${i}.json`, text: `{\n${fields.map((f) => `  "${f.key}": "${mark(f)}"`).join(',\n')}\n}` };
    }
    const lines = Array.from({ length: int(2, 6) }, () => {
      if (random() < 0.4) return clutterLine();
      const fields = Array.from({ length: int(1, 4) }, field);
      const separator = pick(['=', '=', ': ']);
      return `${time()} ${pick(['INFO', 'WARN', 'ERROR'])} ${pick(['request done', 'retrying', 'upstream failed'])} ${fields.map((f) => f.key + separator + mark(f)).join(' ')}`;
    });
    return { name: `gen-${i}.log`, text: lines.join('\n') };
  });
}

/**
 * LLM-designed contrastive gray-area, multilingual, and complex-format training corpus.
 * Uses vocabulary disjoint from `stress.ts` and `complex.txt` so benchmarks remain honest.
 */
export function boundaryCorpus(count = 1800, seed = 42): Snippet[] {
  const random = makeRandom(seed);
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const chars = (alphabet: string, n: number) =>
    Array.from({ length: n }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
  const pad = (n: number) => String(n).padStart(2, '0');

  // Person vs object parent nouns for 2x2 contrastive nested JSON/JSONL minimal pairs
  const personParents = [
    'customer', 'user', 'member', 'contact', 'recipient', 'patient', 'employee',
    'owner', 'buyer', 'author', 'person', 'student', 'passenger', 'account',
    'profile', 'applicant', 'guest', 'driver', 'nurse', 'doctor', 'client',
    'subscriber', 'assignee', 'requester', 'approver', 'payer', 'sender',
    'receiver', 'beneficiary', 'candidate', 'holder', 'guardian', 'users', 'customers',
  ];
  const objectParents = [
    'product', 'service', 'project', 'package', 'item', 'category', 'plan',
    'theme', 'color', 'store', 'collection', 'font', 'palette', 'module',
    'brand', 'plugin', 'event', 'widget', 'header', 'role', 'currency',
    'stage', 'step', 'component', 'channel', 'template', 'campaign', 'workspace',
    'metric', 'queue', 'bucket', 'device', 'platform', 'browser', 'products',
  ];
  // Ambiguous 1-word and 2-word names (disjoint from stress.ts contextSnippets)
  const ambigSingle = [
    'Hazel', 'Coral', 'Sterling', 'Ash', 'Brooks', 'Reed', 'Stone', 'Clay',
    'Forest', 'River', 'Sky', 'Aurora', 'Violet', 'Amber', 'Ruby', 'Pearl',
    'Slate', 'Cobalt', 'Velvet', 'Linen', 'Cedar', 'Willow', 'Aspen', 'Rowan',
    'Briar', 'Morgan', 'Taylor', 'Jordan', 'Casey', 'Quinn', 'Avery', 'Riley',
    'Saffron', 'Jasper', 'Cyrus', 'Gemma', 'Laurel', 'Maren', 'Nolan', 'Tessa',
  ];
  const ambigPair = [
    'Rowan Frost', 'Hazel Crest', 'Cobalt Studio', 'Cedar Craft', 'Amber Vale',
    'Willow Bay', 'Velvet Touch', 'Slate Works', 'Linen Loom', 'Coral Ridge',
    'Morgan Hale', 'Clara Bennett', 'Arthur Pendelton', 'Nadia Okafor',
    'Samir Patel', 'Elena Morales', 'Toby Lindholm', 'Sora Takahashi',
    'Briar Creek', 'Aspen Glow', 'Sterling Peak', 'Pearl Harbor', 'Ruby Lane',
  ];

  // Multilingual names & ordinary messages (strictly disjoint from stress.ts)
  const multiNames = [
    '陈思远', '林嘉豪', '周婉婷', '高橋 健太', '鈴木 美咲', '정민수', '최서연', '鄧', '吳',
    'Дмитрий Соколов', 'Елена Морозова', 'Олег Козлов', 'Оксана Шевченко', 'Νίκος Παπαδάκης',
    'Σοφία Γεωργίου', 'عمر خالد', 'فاطمة الزهراء', 'طارق منصور', 'דוד מזרחי', 'תמר אברהם',
    'अर्जुन वर्मा', 'नेहा गुप्ता', 'สมชาย ใจดี', 'Céline Moreau', 'François Lefèvre',
    'Łukasz Kowalski', 'Mert Özdemir', 'Inês Carvalho', 'Søren Kierkegaard', 'Benoît Marchand',
    'Trần Minh Quân', 'Aïcha Diallo', 'Klara Lindqvist', 'Gábor Szabó', 'Nerea Etxebarria',
  ];
  const multiMessages = [
    '操作完成', '正在同步', '数据无效', '接続エラー', '再試行中', '読み込み完了', '성공적으로 저장됨',
    '인증 실패', 'Сервер недоступен', 'Повторите попытку', 'Данные сохранены', 'فشل التحقق',
    'انتهت المهلة', 'تم الإلغاء', 'Σύνδεση απέτυχε', 'Ολοκληρώθηκε', 'प्रक्रिया सफल',
    'त्रुटि हुई', 'הפעולה הושלמה', 'שגיאת מערכת', 'Connexion réussie', 'Fichier introuvable',
    'Actualización lista', 'Tiempo agotado', 'Vorgang abgebrochen', 'Ungültige Eingabe',
    'Bağlantı kesildi', 'Nieprawidłowe dane', 'Operação concluída', 'ดำเนินการเสร็จสิ้น',
  ];
  const multiNameKeys = [
    'recipient', 'customerName', 'firstName', 'lastName', 'full_name', 'displayName',
    'owner', 'user_name', 'contactName', 'patient', 'applicant', 'driver', 'name',
    'nombre', 'apellido', 'prénom', 'vorname', 'nachname', '姓名', 'имя', 'фамилия',
  ];
  const multiSafeKeys = [
    'title', 'message', 'productName', 'description', 'status', 'result', 'error',
    'comment', 'category', 'label', 'note', 'estado', '状态', 'themeName', 'planName',
  ];

  const snippets: Snippet[] = [];
  for (let i = 0; i < count; i++) {
    const r = random();
    if (r < 0.24) {
      // 2x2 contrastive nested JSON & JSONL pairs (same value under person vs object parent)
      const val = random() < 0.55 ? pick(ambigSingle) : pick(ambigPair);
      const isPerson = random() < 0.5;
      const parent = isPerson ? pick(personParents) : pick(objectParents);
      const marked = isPerson ? `«${val}»` : val;
      const shape = int(0, 3);
      if (shape === 0) {
        snippets.push({ name: `bnd-nest-${i}.json`, text: JSON.stringify({ [parent]: { name: marked }, status: 'ok' }) });
      } else if (shape === 1) {
        snippets.push({ name: `bnd-arr-${i}.json`, text: JSON.stringify({ [parent]: [{ name: marked }], count: int(1, 20) }) });
      } else if (shape === 2) {
        const otherParent = isPerson ? pick(objectParents) : pick(personParents);
        const otherVal = pick(ambigPair);
        const otherMarked = isPerson ? otherVal : `«${otherVal}»`;
        snippets.push({
          name: `bnd-jsonl-${i}.jsonl`,
          text: [
            JSON.stringify({ level: 'INFO', [parent]: { name: marked }, event: 'sync' }),
            JSON.stringify({ level: 'INFO', [otherParent]: { name: otherMarked }, event: 'done' }),
          ].join('\n'),
        });
      } else {
        // Bare `name` balanced: package/manifest/header (negative) vs person record (positive)
        if (random() < 0.6) {
          const svc = `${pick(['billing', 'checkout', 'auth', 'notify', 'search', 'media', 'edge'])}-${pick(['worker', 'service', 'api', 'gateway', 'ui', 'cli'])}`;
          const hdr = pick(['Content-Type', 'Accept-Encoding', 'Cache-Control', 'User-Agent', 'X-Request-Id']);
          snippets.push({
            name: `bnd-pkg-${i}.json`,
            text: JSON.stringify({
              name: random() < 0.6 ? svc : hdr,
              version: `${int(1, 5)}.${int(0, 20)}.${int(0, 9)}`,
              role: { name: pick(['viewer', 'editor', 'guest', 'operator']) },
              currency: { name: pick(['USD', 'EUR', 'GBP', 'JPY', 'CAD']) },
            }),
          });
        } else {
          snippets.push({
            name: `bnd-person-${i}.json`,
            text: JSON.stringify({ name: `«${pick(ambigPair)}»`, status: 'active', active: true }),
          });
        }
      }
    } else if (r < 0.46) {
      // Multilingual PII & harmless messages across JSON and logs
      const sensitive = random() < 0.55;
      const key = sensitive ? pick(multiNameKeys) : pick(multiSafeKeys);
      const val = sensitive ? pick(multiNames) : pick(multiMessages);
      const outVal = sensitive ? `«${val}»` : val;
      if (random() < 0.55) {
        snippets.push({
          name: `bnd-ml-${i}.json`,
          text: JSON.stringify({ [key]: outVal, status: pick(multiMessages), attempt: int(1, 5) }),
        });
      } else {
        snippets.push({
          name: `bnd-ml-${i}.log`,
          text: `INFO ${key}=${val.includes(' ') ? JSON.stringify(outVal) : outVal} elapsed=${int(5, 400)}ms`,
        });
      }
    } else if (r < 0.68) {
      // Complex structured formats: XML, PostgreSQL, SQL INSERT, access logs, arrays, missing PII keys
      const kind = int(0, 5);
      const fn = pick(['Amira', 'Tomasz', 'Kenji', 'Nadia', 'Mateo', 'Freya', 'Idris', 'Sonia', 'Hector', 'Mei']);
      const ln = pick(['Benali', 'Nowak', 'Sato', 'Mansour', 'Ruiz', 'Lind', 'Mensah', 'Kapur', 'Vega', 'Zhou']);
      const dob = `${int(1955, 2002)}-${pad(int(1, 12))}-${pad(int(1, 28))}`;
      if (kind === 0) {
        const mid = `${pick(['MEM', 'PAT', 'CLM'])}${chars(DIGITS, int(6, 8))}`;
        snippets.push({
          name: `bnd-xml-${i}.xml`,
          text: `<Record><FirstName>«${fn}»</FirstName><LastName>«${ln}»</LastName><DateOfBirth>«${dob}»</DateOfBirth><MemberId>«${mid}»</MemberId><Status>active</Status></Record>`,
        });
      } else if (kind === 1) {
        const uname = `${fn.toLowerCase()}${pick(['', '.', '_'])}${ln.toLowerCase()}${random() < 0.4 ? int(1, 99) : ''}`;
        snippets.push({
          name: `bnd-pg-${i}.log`,
          text: `DETAIL: Key (${pick(['username', 'login', 'account_owner', 'member_id'])})=(«${uname}») already exists.`,
        });
      } else if (kind === 2) {
        snippets.push({
          name: `bnd-sql-${i}.log`,
          text: `INFO SQL INSERT INTO patients (first_name, last_name, dob) VALUES ('«${fn}»', '«${ln}»', '«${dob}»')`,
        });
      } else if (kind === 3) {
        const uname = `${fn.toLowerCase()}.${ln.toLowerCase()}`;
        snippets.push({
          name: `bnd-access-${i}.log`,
          text: `«203.0.113.${int(1, 250)}» - «${uname}» [25/Dec/2026:12:00:${pad(int(0, 59))} +0000] "GET /dashboard HTTP/1.1" 200 ${int(200, 9000)}`,
        });
      } else if (kind === 4) {
        snippets.push({
          name: `bnd-arrp-${i}.json`,
          text: JSON.stringify({
            assignees: [`«${fn} ${ln}»`, `«${pick(ambigPair)}»`],
            patient: `«${fn} ${ln}»`,
            status: pick(['open', 'pending', 'closed']),
          }),
        });
      } else {
        const passNo = `${pick(['P', 'A', 'X'])}${chars(DIGITS, 7)}`;
        const taxNo = `${pick(['TIN', 'TAX', 'SSN'])}-${chars(DIGITS, 6)}`;
        const claimNo = `CLM-${int(2023, 2026)}-${chars(DIGITS, 5)}`;
        const sig = `${chars(MIXED, 5)}%2B${chars(MIXED, 5)}%2F${chars(MIXED, 10)}`;
        const shortRef = `${chars(LOWER, 1)}${chars(DIGITS, 4)}${chars(LOWER, 1)}${chars(DIGITS, 1)}`;
        snippets.push({
          name: `bnd-ids-${i}.json`,
          text: random() < 0.55
            ? JSON.stringify({
                passport: `«${passNo}»`,
                taxId: `«${taxNo}»`,
                claimNo: `«${claimNo}»`,
                member_id: int(2, 99),
              }).replace(/"member_id":(\d+)/, '"member_id":«$1»')
            : random() < 0.5
              ? `GET /bucket/file.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=«${sig}»&X-Amz-Expires=${pick([60, 300, 900, 3600])} HTTP/1.1`
              : `INFO job=resize-${int(1000, 9999)} width=1920x1080 ${pick(['userRef', 'acctRef', 'memberRef', 'custRef'])}=«${shortRef}»`,
        });
      }
    } else {
      // Hard-negative gray-area controls (LLM token counts, SRI hashes, git SHAs, UI phrases, TTLs, SQL/jobs)
      const kind = int(0, 5);
      if (kind === 0) {
        snippets.push({
          name: `bnd-llm-${i}.json`,
          text: JSON.stringify({
            model: pick(['gpt-4o', 'claude-3-5', 'gemini-2.5']),
            usage: { input_tokens: int(50, 8000), output_tokens: int(20, 4000), total_tokens: int(100, 12000) },
            max_tokens: pick([1024, 2048, 4096, 8192]),
            tokens: int(100, 2000),
          }),
        });
      } else if (kind === 1) {
        const sri = `sha512-${chars(MIXED + '+/', 86)}==`;
        const sha = chars(HEX, 40);
        const dig = `sha256:${chars(HEX, 64)}`;
        snippets.push({
          name: `bnd-hash-${i}.log`,
          text: `INFO asset integrity="${sri}" revision=${sha} shasum=${chars(HEX, 40)} ref=refs/heads/${pick(['main', 'release', 'dev'])} container=${dig}`,
        });
      } else if (kind === 2) {
        snippets.push({
          name: `bnd-ui-${i}.log`,
          text: `INFO rendered ${pick(['customer portal', 'member benefits', 'user menu', 'login button', 'account settings', 'member upgrade', 'user profile'])} foreign_key=${pick(['user_id', 'account_id', 'order_id'])} expires_in=${pick([300, 900, 3600])} expiresIn=${pick([60, 600, 1800])}`,
        });
      } else if (kind === 3) {
        const wordA = pick(['summerday', 'wintertime', 'springboard', 'autumnleaf', 'moonlight', 'sunflower', 'riverbank']);
        const labelCode = `${pick(['Cobalt', 'Amber', 'Cedar', 'Slate', 'Willow'])}-${pick(['Ridge', 'Creek', 'Vale', 'Peak', 'Harbor'])}-${int(1000, 9999)}`;
        const benignTag = `${pick(['xtask', 'xitem', 'xnode', 'xpart', 'xcache', 'xstep'])}_${chars(HEX, 7)}`;
        snippets.push({
          name: `bnd-job-${i}.log`,
          text: [
            `INFO worker job=${pick(['resize', 'email', 'sync', 'cleanup', 'index'])}-${int(1000, 9999)} ua=${pick(['okhttp', 'axios', 'got', 'curl'])}-${int(1, 9)}.${int(0, 20)}.${int(0, 9)} status=200`,
            `echo ${wordA}`,
            `nothing to see today, ${benignTag}`,
            `{"caseVariant":"${labelCode}","status":"ok"}`,
          ].join('\n'),
        });
      } else if (kind === 4) {
        snippets.push({
          name: `bnd-code-${i}.log`,
          text: `ERROR ${pick(['ORA', 'BEA', 'HHH', 'JBAS', 'WFLY'])}-${pad(int(100, 99999))} GPU=${pick(['RTX', 'GTX'])}-${pick([3080, 4080, 4090])} patch=KB-${int(1000000, 9999999)}`,
        });
      } else {
        const uname = `${pick(['jdoe', 'amara', 'kpatel', 'mrossi', 'lsato', 'dchen', 'rgarcia', 'nkim'])}`;
        snippets.push({
          name: `bnd-ph-${i}.log`,
          text: [
            `WARN value=[FILTERED] secret=(sensitive value) token=\${API_KEY} key={{SECRET}} PWD=/srv/www/${pick(['app', 'api', 'billing'])}`,
            `WARN pam_unix(passwd:chauthtok): password changed for «${uname}»`,
            `INFO Failed authentication attempt for «${uname}» from 127.0.0.1`,
          ].join('\n'),
        });
      }
    }
  }
  return snippets;
}
