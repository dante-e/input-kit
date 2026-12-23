import type { Snippet } from './snippets.ts';

/** Optional training inputs. Never include the reserved test set here. */
export const TRAINING_LOGS = ['real-dev.txt', 'real-dev2.txt', 'real-check.txt'];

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
    return `/${pick(['users', 'accounts', 'orders', 'members', 'carts', 'charges', 'invoices', 'v2/events'])}/«${id}»${pick(['', '/edit', '/items'])}`;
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
  // A login after "user", "for", "by", or syslog hostname lines.
  const personSentence = (): string => {
    const roll = random();
    if (roll < 0.22) {
      const host = `${pick(['ridgeway', 'prod-api', 'web', 'node', 'edge', 'db', 'app'])}-${pick(['a', 'b', 'east', 'west', '01', '12'])}${pick(['', `-${int(1, 20)}`])}`;
      const daemon = pick(['sshd', 'sudo', 'systemd', 'nginx', 'postgres', 'cron']);
      return `${pick(['Jan', 'Feb', 'Mar', 'Oct', 'Nov', 'Dec'])} ${int(1, 28)} ${pad(int(0, 23))}:${pad(int(0, 59))}:${pad(int(0, 59))} «${host}» ${daemon}[${int(100, 39999)}]: ${pick([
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
        `Default file system [${pick(['hdfs', 'redis', 'postgres', 'amqp', 'sftp'])}://«${pick(['node', 'cluster', 'broker', 'db'])}-${chars(LOWER, 2)}-${int(10, 99)}»:${pick([9000, 6379, 5432, 5672])}]`,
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
