import type { Snippet } from './snippets.ts';

/**
 * Everyday log lines from many kinds of software, with invented values.
 * UPPERCASE slots hold values to hide and lowercase slots hold values to leave readable.
 * Do not copy lines from `public-test.txt` or `commerce-test.txt` here: they must stay unseen.
 */
const LOG_GROUPS: Record<string, string[]> = {
  auth: [
    '{ts} WARN  AuthService - Login rejected for {LOGIN}: bad password (attempt {n})',
    '{ts} INFO  AuthService - {LOGIN} logged in from {IP}',
    '{ts} INFO  Session opened by {LOGIN}, idle limit {n}m',
    '{ts} WARN  Account {LOGIN} locked after {n} failures',
    '{ts} INFO  Password reset mail queued for {LOGIN}',
    '{ts} DEBUG Loading {adj} policy for realm {svc}',
    '{ts} INFO  Granted role {role} to {LOGIN} (requested by {LOGIN})',
    '{ts} ERROR LDAP bind failed for uid={LOGIN},ou=people,dc={svc}',
    '{ts} INFO  Two-factor check passed: {LOGIN}, method={mfa}',
    '{ts} WARN  Unknown account "{LOGIN}" tried {verb} on {svc}',
    '{ts} INFO  Impersonation started: {LOGIN} -> {LOGIN}',
    '{ts} INFO  Refresh token rotated, old={SECRET}',
    '{ts} DEBUG Handler {class} accepted scheme {mfa}',
    '{ts} WARN  password check failed for {LOGIN}',
    '{ts} INFO  logout {LOGIN} after {dur}',
    'su: pam_authenticate: Authentication failure for {LOGIN}',
    'useradd[{pid}]: new user: name={LOGIN}, UID={uid}, GID={uid}, home=/home/{LOGIN}, shell=/bin/bash',
    'passwd[{pid}]: password for {LOGIN} changed by {LOGIN}',
    'gdm-password][{pid}]: gkr-pam: unable to locate daemon control file',
    'polkitd[{pid}]: Registered Authentication Agent for unix-session:{n} (system bus name :1.{n})',
    'systemd-logind[{pid}]: New session {n} of user {LOGIN}.',
    'systemd-logind[{pid}]: Session {n} logged out. Waiting for processes to exit.',
  ],
  people: [
    '{ts} INFO  Assigned ticket #{n} to {NAME}',
    '{ts} INFO  {NAME} commented on ticket #{n}: "{prose}"',
    '{ts} INFO  Sending welcome letter to {NAME}, {STREET}, {CITY}',
    '{ts} WARN  Could not reach {NAME} by phone, retry in {dur}',
    '{ts} INFO  Shift handover: {NAME} to {NAME}',
    '{ts} INFO  Appointment booked with {NAME} at {time}',
    '{ts} INFO  Caller {NAME} waited {dur} in queue {svc}',
    '{ts} ERROR Duplicate contact: {NAME} ({CITY}) merged into {NAME}',
    '{ts} INFO  signed off by {NAME}',
    '{ts} INFO  Parcel handed to {NAME}, signature captured',
    '{ts} INFO  Badge printed for visitor {NAME} (host: {NAME})',
    '{ts} INFO  {Product} added to wishlist',
    '{ts} INFO  Category {Product} refreshed with {n} items',
    '{ts} INFO  Banner "{Product}" shown {n} times',
    '{ts} INFO  Report {Product} generated in {dur}',
    '{ts} INFO  Theme {Product} activated for store {svc}',
    '{ts} WARN  Translation missing: {Product} ({locale})',
    '{ts} INFO  Campaign {Product} started, {n} recipients',
    '{ts} INFO  delivered to {NAME} in {CITY}',
    '{ts} INFO  {Product} is out of stock',
  ],
  ids: [
    '{ts} INFO  loaded {idKey} {ACCOUNT} in {dur}',
    '{ts} INFO  {idKey}={ACCOUNT} status={status} took={dur}',
    '{ts} INFO  {idKey}: {ACCOUNT}, {idKey}: {ACCOUNT}, retry_count={n}',
    '{ts} WARN  {idKey} {ACCOUNT} {past}, {n} attempts',
    '{ts} DEBUG traceparent={TRACEPARENT} sampled=true',
    '{ts} DEBUG span {past} parent={HEX} parentSpan={HEX} tier={adj}',
    '{ts} INFO  request {REQUEST} {past} in {dur}',
    '{"{idKey}":"{ACCOUNT}","state":"{status}","version":"{version}"}',
    '{"{idKey}":{NUMBER},"kind":"{const}","count":{n}}',
    '{"device":"{DEVICE}","action":"{verb}","otp":"{NUMBER}"}',
    '{ts} INFO  GET /{path1}/{ACCOUNT}/{noun}s 200 {n}ms',
    '{ts} INFO  street={STREET} confirmed=true',
    '{ts} INFO  recipient={NAME} city={CITY} postcode={NUMBER} weight={ratio}',
    '{"street":"{STREET}","city":"{CITY}","country":"NL","parcels":{n}}',
    'const {idWord} = "{ACCOUNT}";',
    '- Check {idWord}={ACCOUNT} and restart {svc}.',
    '{ts} INFO  order {digits8} {past} for {idWord} {ACCOUNT}',
    '{ts} INFO  build {hex8} of {svc} {past}, image sha256:{hex40}',
    '{ts} INFO  buffer {n} of {n} at offset {epoch}',
  ],
  records: [
    '{ts} INFO  booking {CODE} confirmed for {NAME}, coach {n}',
    '{ts} INFO  Locator {CODE}: {NAME}, {n} bags checked',
    'Check-in {CODE} {NAME} gate {seat} boarding {time}',
    '{ts} INFO  guest {NAME}, suite {n}, frequent-stay number {NUMBER10}',
    'Rental returned by {NAME}, points card {NUMBER10}, {n} km',
    '{ts} INFO  courier {NAME} picked up parcel, van {PLATE}',
    'Inspector {First} {Last} visited site {n}, permit {ACCOUNT}',
    'Driver: {First} {Last}, licence {ACCOUNT}, vehicle {PLATE}',
    'witness {First} {Last} interviewed at {time}',
    'Nurse {First} {Last} admitted patient {First} {Last} to ward {n}',
    'Kundennummer: {NUMBER10}, Name: {NAME}',
    'Numéro client : {NUMBER10} ({NAME})',
    'national id no: {NUMBER11} verified',
    'Personnummer {NUMBER11} saknas i registret',
    'student {First} {Last} enrolled in {Product}, matriculation {NUMBER10}',
    '      SMTP_USERNAME:   {SERVICE}',
    '      DB_USER:         {SERVICE}',
    '      MAIL_LOGIN={SERVICE}',
    '      CACHE_BACKEND:   {prog}',
    '      FEATURE_MODE:    {adj}',
    'temporary password {PASSWORD} sent by text message',
    'your one-time passcode is {NUMBER}, initial password {PASSWORD}',
    'new wifi passphrase: {PASSWORD}',
    'type=USER_LOGIN msg=audit({epoch}:{n}): pid={pid} uid=0 id="{LOGIN}" exe="/usr/sbin/{prog}" res={status}',
    'type=SERVICE_START msg=audit({epoch}:{n}): pid={pid} uid=0 unit={prog} comm="systemd" res=success',
    'Flight {FlightNo} {status}, gate {seat}, {n} seats left',
    'Room type {Product}, {n} nights, rate {price} {currency}',
    'Dosage {n} mg, next check at {time}, ward {n}',
    'invoice total {price} {currency}, tax {price}, due {date}',
  ],
  chat: [
    '[{time}] <{LOGIN}> {prose}',
    '[{time}] <{LOGIN}> ask {First} about the {noun} please',
    '[{time}] <{LOGIN}> {First} said the {noun} is {adj} again',
    '[{time}] * {LOGIN} has joined #{svc}',
    '[{time}] * {LOGIN} has quit (Ping timeout)',
    '[{time}] *** Topic is: {prose}',
    '{date} {time} {First} {Last}: {prose}',
    '{date} {time} bot: {prose}',
    'Customer: hi, my name is {First} {Last}, {prose}',
    'Agent: thanks, {prose}',
    'Agent: thank you {First}, one moment',
    'Note from {First}: {prose}',
    'Reported by {NAME} on {date}',
    'Root cause: {prose}',
    'Next steps: {prose}',
    'My password is {PASSWORD} and it does not work',
    'you can reach me at {PHONE}',
  ],
  csv: [
    '{date},{LOGIN},{verb},{svc},{n},ok',
    '{n};{Last};{First};{CITY};{date};{status}',
    '{n}|{First}|{Last}|{role}|{status}|{date}',
    '{date}\t{LOGIN}\t{class}\t{n}\t{status}',
    '{n},{Product},{sku},{price},{n},{currency}',
    '{sku};{Product};{n};{price};{status}',
    '{sku}|{Product}|{svc}|{n}|{date}',
    '{date} {time}|{svc}|{level}|{class}|{n}|{prose}',
    '{date} {time};{level};{class};{thread};{prose}',
    '{date} {time},{pid},{level},{svc},{prose}',
    '{date}|{time}|{LOGIN}|{role}|{verb}|{status}|{n}',
    '{host}|{svc}|{version}|{status}|{dur}',
    '"{n}","{First} {Last}","{CITY}","{status}"',
    '"{n}","{Product}","{svc}","{status}"',
    '{epoch},{svc},{n},{n},{ratio},{status}',
    '{status}|{n}|{NAME}|{date}|{n}',
    'id,name,city,created,status',
    'sku;title;stock;price;state',
  ],
  json: [
    '{"level":"info","ts":{epoch},"caller":"{file}:{n}","msg":"{prose}","took":"{dur}"}',
    '{"level":"error","logger":"{class}","msg":"{prose}","code":"{const}","attempt":{n}}',
    '{"time":"{ts}","severity":"{level}","service":"{svc}","actor":"{LOGIN}","action":"{verb}"}',
    '{"event":"{const}","by":"{LOGIN}","target":"{svc}","result":"{status}"}',
    '{"event":"profile.updated","contact":{"first":"{First}","last":"{Last}","town":"{CITY}"},"ok":true}',
    '{"type":"{const}","title":"{Product}","sku":"{sku}","qty":{n},"price":{price}}',
    '{"job":"{svc}","worker":"{thread}","state":"{status}","elapsed":"{dur}","rows":{n}}',
    '{"kind":"{Product}","mode":"{adj}","shell":"{prog}","theme":"{Product}"}',
    '{"msg":"user {LOGIN} {past} {svc}","lvl":"{level}"}',
    '{"msg":"module {class} {past}","lvl":"{level}","build":"{version}"}',
    '{"host":"{host}","unit":"{prog}.service","signal":"{sig}","exit":{n}}',
    '{"apiKey":"{SECRET}","endpoint":"/{svc}/{noun}","timeout":{n}}',
    '{"opened_by":"{NAME}","subject":"{prose}","queue":"{svc}"}',
    '{"sender":"{NAME}","channel":"{svc}","text":"{prose}"}',
    '{"cartCode":"{digits8}","entries":{n},"site":"{svc}"}',
    '{"orderEntry":{n},"product":"{Product}","warehouse":"{svc}","unit":"pieces"}',
  ],
  app: [
    '{ts} [{thread}] {level} {class} - {prose}',
    '{ts} [{thread}] {level} {class} - Started {Product} in {dur}',
    '{ts} [{thread}] {level} {class} - {verb} {noun} {past} in {dur}',
    '{ts} [{thread}] {level} {class} - config {key}={adj}, {key}={n}, {key}={prog}',
    '{ts} [{thread}] {level} {class} - Loaded {n} {noun}s from {path}',
    '{ts} [{thread}] {level} {class} - state {const} -> {const}',
    '{ts} [{thread}] {level} {class} - owner={class} table={table} index={table}_idx',
    '{ts} [{thread}] {level} {class} - account type {adj} mapped to {const}',
    '{ts} [{thread}] {level} {class} - session store {prog} {status}',
    '{ts} [{thread}] {level} {class} - user agent parsed as {Browser} on {Os}',
    '{ts} [{thread}] {level} {class} - key {const} not found in {path}',
    '{ts} [{thread}] {level} {class} - token bucket {adj}, refill {n}/s',
    '{ts} [{thread}] {level} {class} - processing cart {digits8} with {n} entries',
    '{ts} [{thread}] {level} {class} - member {LOGIN} {past} the {noun}',
    '{ts} [{thread}] {level} {class} - created by {LOGIN}, approved by {LOGIN}',
    '{ts} [{thread}] {level} {class} - api_secret={SECRET} region={region}',
    '{ts} [{thread}] {level} {class} - connecting as {LOGIN} with password {PASSWORD}',
    '\tat {class}.{method}({Class}.java:{n})',
    'Caused by: {class}Exception: {prose}',
    '{level}:{class}:{prose}',
    '{ts} {level} {file}:{n} {prose}',
    '{ts} {level} {file}:{n} {verb}() returned {const}',
    '  File "{path}", line {n}, in {method}',
    '{Class}Error: {prose}',
  ],
  system: [
    'kernel: [{ratio}] {prog}: {prose}',
    'kernel: [{ratio}] {prog} {hex8}:{n}: {adj} link is {status}',
    'kernel: RIP: 0010:{method}+0x{hex4}/0x{hex4}',
    'kernel: RAX: {hex16} RBX: {hex16} RCX: {hex16}',
    'kernel: Call Trace: {method}+0x{hex4}/0x{hex4} [{prog}]',
    'systemd[1]: Started {Product}.',
    'systemd[1]: {prog}.service: Main process exited, code=exited, status={n}/{const}',
    'systemd[1]: Reached target {Product}.',
    'dbus-daemon[{pid}]: [system] Activating service name=\'org.{svc}.{Class}\' requested by \':1.{n}\' (uid={n} pid={pid} comm="{prog}")',
    'NetworkManager[{pid}]: <info> device ({nic}): state change: {adj} -> {adj} (reason \'{noun}\')',
    'dhclient[{pid}]: DHCPREQUEST on {nic} to 255.255.255.255 port 67',
    'crond[{pid}]: ({LOGIN}) CMD ({path} --{key})',
    'sshd[{pid}]: Disconnected from user {LOGIN} {IP} port {port}',
    'sudo: {LOGIN} : TTY=pts/{n} ; PWD=/home/{LOGIN} ; USER=root ; COMMAND={path}',
    'cupsd[{pid}]: Printer {Class} {status}, job {n} queued by {LOGIN}',
    'packagekit: installed {pkg}-{version}.x86_64',
    '{date} {time} installed {pkg}:amd64 {version}',
    'EventID={n} Provider={Class} Channel=Application Level={level}',
    'The {Product} service entered the {adj} state.',
    'smartd[{pid}]: Device: /dev/{nic}, SMART Usage Attribute: {n} {Class} changed from {n} to {n}',
    'ntpd[{pid}]: adjusting clock frequency by {ratio} to {ratio} ppm',
  ],
  build: [
    '> Task :{svc}:compile{Class} UP-TO-DATE',
    '[INFO] Building {Product} {version}',
    '[INFO] --- {pkg}:{version}:{verb} (default) @ {svc} ---',
    'Downloading {pkg}-{version}.tar.gz ({n} kB)',
    'npm WARN deprecated {pkg}@{version}: {prose}',
    'Step {n}/{n} : RUN {prog} install {pkg}',
    ' ---> {hex12}',
    'commit {hex40}',
    'Author: {NAME} <{EMAIL}>',
    'Merge branch \'{noun}/{svc}\' into {adj}',
    'PASS {path} ({dur})',
    'FAIL {Class} > {prose}',
    'chunk {svc}.{hex8}.js {n} kB [emitted]',
    'Deploying {svc}@{version} to {region}, triggered by {LOGIN}',
    'reviewers: {LOGIN}, {LOGIN}',
    'warning: unused variable `{method}` in {path}',
    'export {const}={adj}',
    'export {const}_PASSWORD={PASSWORD}',
  ],
  database: [
    'SELECT {key}, {key} FROM {table} WHERE {key} = {n} ORDER BY {key}',
    "UPDATE {table} SET first_name = '{First}', town = '{CITY}' WHERE id = {n}",
    "UPDATE {table} SET state = '{status}', kind = '{const}' WHERE id = {n}",
    'ERROR: relation "{table}" does not exist at character {n}',
    'ERROR: duplicate key value violates unique constraint "{table}_pkey"',
    'LOG: duration: {ratio} ms statement: DELETE FROM {table} WHERE {key} < {n}',
    'LOG: connection authorized: user={LOGIN} database={table}',
    'LOG: checkpoint complete: wrote {n} buffers ({ratio}%)',
    'DETAIL: Process {pid} waits for ShareLock on transaction {n}; blocked by process {pid}.',
    'Migration {digits8}_{table} {past} in {dur}',
    'CREATE USER {LOGIN} IDENTIFIED BY \'{PASSWORD}\'',
    'pool={svc} active={n} idle={n} waiting={n}',
  ],
  network: [
    '{ts} {svc} forward {prog} {past} {n} packets, {n} dropped',
    '{ts} vpn: {LOGIN} connected from {IP}, assigned {IP}',
    '{ts} vpn: tunnel {svc} {status}, cipher {const}',
    '{ts} wifi: station {MAC} associated with {svc}',
    '{ts} smtp: queued as {QUEUE}, relay={svc}, status={status}',
    '{ts} imap: Login: user=<{LOGIN}>, method={mfa}, rip={IP}',
    '{ts} ftp: {LOGIN} uploaded {path} ({n} bytes)',
    '{ts} dns: query A {svc}. type {const} {status}',
    '{ts} proxy {svc} {IP}:{port} {status} {n}ms',
    '{ts} radius: Access-Reject for {LOGIN} nas {svc}',
    'GET /{svc}/{noun}?page={n}&sort={key}&view={adj} HTTP/1.1',
    'GET /{svc}/{noun}?sid={SECRET} HTTP/1.1',
    'User-Agent: {Browser}/{version} ({Os})',
    'X-Powered-By: {Class}/{version}',
    'Set-Cookie: sid={SECRET}; Path=/{svc}; HttpOnly',
  ],
};

const list = (words: string) => words.split(' ');
const LOGIN_WORDS = list('skylark bluebird moose nightowl pixel gardener quasar biscuit tundra marlin cobbler zephyr noodle rocket sparrow captain wizard maverick');
const FIRST = list('amina bruno carla dmitri elif femi greta hiro ines jonas kavya lars mirela nadia oskar paula quentin rosa stefan tuva umar vera wanda xenia yusuf zofia marek leila tomas ingrid mei kwame anneke rajesh siobhan pedro linh tariq bjorn chiara dale robin paige grant miles faith');
const LAST = list('okafor lindgren moreau castillo novak haddad brandt sorensen petrov ferreira kowalska nakamura osei varga dimitrov reyes holm tanaka mbeki santoro iyer oconnell vandenberg achterberg rahman quist fontaine wood marsh field price small');
const CITIES = list('Tilburg Aarhus Porto Gdansk Ravenna Leeds Uppsala Malaga Tampere Ghent Pune Fresno Boise Dayton Kisumu Osaka Lausanne Graz Halifax Toledo');
const SLOT = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

export function templateCorpus(count = 5000, seed = 77): Snippet[] {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!;
  const pad = (n: number) => String(n).padStart(2, '0');
  const title = (word: string) => word[0]!.toUpperCase() + word.slice(1);
  const chars = (alphabet: string, n: number) => Array.from({ length: n }, () => alphabet[int(0, alphabet.length - 1)]).join('');
  const hex = (n: number) => chars('0123456789abcdef', n);
  const MIXED = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const svc = () => pick(list('billing catalog search checkout inventory notifier gateway scheduler media reports ledger sync mailer importer pricing storefront backoffice crawler metrics archive'));
  const noun = () => pick(list('backup invoice report queue printer shipment cache dashboard ticket schedule template index snapshot import folder export label voucher feed policy'));
  const adj = () => pick(list('slow empty stale internal external primary secondary manual automatic weekly nightly broken ready disconnected activated prepare strict relaxed compact verbose lazy eager'));
  const verb = () => pick(list('login export import approve publish archive delete sync rebuild validate restart upload download refresh schedule cancel'));
  const past = () => pick(list('exported imported approved published archived removed synchronized rebuilt validated restarted uploaded refreshed scheduled cancelled opened renamed'));
  const Class = () => pick(['Order', 'Price', 'Media', 'Index', 'Report', 'Customer', 'Session', 'Payment', 'Account', 'User', 'Stock', 'Tax']) +
    pick(['Service', 'Controller', 'Repository', 'Listener', 'Job', 'Validator', 'Converter', 'Strategy', 'Interceptor', 'Factory', 'Populator', 'Worker']);
  const date = () => pick([
    () => `${int(2019, 2026)}-${pad(int(1, 12))}-${pad(int(1, 28))}`,
    () => `${pad(int(1, 28))}/${pad(int(1, 12))}/${int(2019, 2026)}`,
    () => `${pad(int(1, 28))}.${pad(int(1, 12))}.${int(2019, 2026)}`,
  ])();
  const time = () => `${pad(int(0, 23))}:${pad(int(0, 59))}:${pad(int(0, 59))}`;
  const version = () => `${int(0, 24)}.${int(0, 40)}.${int(0, 30)}${pick(['', '', '-SNAPSHOT', '-rc1', '.Final', '+build7'])}`;
  const prose = () => pick([
    () => `the ${noun()} ${noun()} is ${adj()} since ${pick(['Monday', 'Friday', 'yesterday', 'the last release', 'March'])}`,
    () => `${title(verb())} of ${noun()} ${past()} successfully`,
    () => `could not ${verb()} ${noun()}, will retry`,
    () => `Unexpected ${noun()} while reading ${noun()}`,
    () => `${title(noun())} ${adj()}, falling back to ${adj()} mode`,
    () => `no ${noun()} for ${noun()} ${adj()}`,
    () => `user ${noun()} ${past()}`,
    () => `account ${pick(['settings', 'overview', 'cleanup', 'migration'])} ${past()}`,
    () => `waiting for ${noun()} by ${adj()} worker`,
    () => `owner ${pick(['changed', 'missing', 'unset', 'lookup'])} on ${noun()}`,
    () => `please check the ${adj()} ${noun()}`,
    () => `Vorgang ${pick(['erfolgreich', 'fehlgeschlagen', 'gestartet'])}, ${pick(['Verbindung getrennt', 'Datei fehlt', 'neuer Versuch'])}`,
    () => pick(['Connexion refusée', 'Archivo no encontrado', 'Verbinding verbroken', 'Accesso negato', 'Tilkobling mislyktes']),
  ])();
  const slots: Record<string, () => string> = {
    svc, noun, adj, verb, past, date, time, version, prose, Class,
    n: () => String(int(1, 10 ** int(1, 5))),
    pid: () => String(int(100, 99999)), uid: () => String(int(1000, 6000)), port: () => String(int(1024, 65000)),
    epoch: () => `17${chars('0123456789', 8)}${pick(['', `.${chars('0123456789', 6)}`, '123'])}`,
    ts: () => pick([
      () => `${date()} ${time()}`,
      () => `${int(2019, 2026)}-${pad(int(1, 12))}-${pad(int(1, 28))}T${time()}.${int(100, 999)}Z`,
      () => `${int(2019, 2026)}-${pad(int(1, 12))}-${pad(int(1, 28))} ${time()},${int(100, 999)}`,
      () => `${pick(list('Jan Feb Apr Jun Sep Nov'))} ${int(1, 28)} ${time()} ${slots.host!()}`,
    ])(),
    dur: () => pick([`${int(1, 900)}ms`, `${int(1, 90)}.${int(1, 999)}s`, `${int(1, 60)} minutes`, `${int(1, 9)}m${int(1, 59)}s`, `${int(1, 999)}.${int(1, 99)}µs`]),
    ratio: () => `${int(0, 9999)}.${chars('0123456789', int(2, 6))}`,
    price: () => `${int(1, 900)}.${pad(int(0, 99))}`,
    currency: () => pick(['EUR', 'USD', 'SEK', 'INR']),
    digits8: () => `00${chars('0123456789', 6)}`,
    sku: () => pick([`${chars('ABCDEFGHKLMNPRST', 2)}-${int(1000, 99999)}`, `${int(100, 999)}-${chars('ABCDEFGH', 3)}-${pick(['S', 'M', 'XL'])}`]),
    hex4: () => hex(int(2, 4)), hex8: () => hex(8), hex12: () => hex(12), hex16: () => hex(16), hex40: () => hex(40),
    level: () => pick(['INFO', 'WARN', 'ERROR', 'DEBUG', 'Warning', 'notice', 'TRACE']),
    status: () => pick(list('ok failed pending ACTIVE closed shipped SUCCESS rejected queued READY degraded up down Paid Cancelled')),
    role: () => pick(list('editor viewer billing-admin auditor maintainer Owner Reader support_agent')),
    mfa: () => pick(['TOTP', 'WebAuthn', 'PLAIN', 'CRAM-MD5', 'Kerberos', 'NTLM', 'push']),
    locale: () => pick(['de_DE', 'pt-BR', 'nl', 'sv_SE']), region: () => pick(['eu-north-1', 'us-west-2', 'westeurope', 'europe-west4']),
    key: () => pick(['batch_size', 'created_at', 'owner_type', 'user_id', 'max-idle', 'retryPolicy', 'session.mode', 'account_state', 'sort', 'customer_group', 'login.mode']),
    table: () => pick(['orders', 'customer_groups', 'price_rows', 'user_sessions', 'stock_levels', 'audit_log', 'media_items', 'cart_entries']),
    const: () => pick(['CONNECTION_RESET', 'ORDER_EXPORTED', 'WAITING', 'E_NOENT', 'USER_CREATED', 'SessionClosed', 'AES256-GCM', 'PaymentAuthorized', 'INVALID_STATE', 'LoginRequired', 'EXIT_FAILURE', 'ACCOUNT_REVIEW']),
    prog: () => pick(list('nginx redis rabbitmq ext4 usb e1000e bluetoothd containerd mariadb postfix fail2ban logrotate wpa_supplicant chronyd python3 ruby bash openvpn dovecot')),
    pkg: () => pick(['libssl3', 'left-pad', 'spring-core', 'python3-yaml', 'maven-jar-plugin', 'webpack-cli', 'openjdk-17-jre', 'postcss', 'commons-lang3']),
    nic: () => pick(['eth0', 'wlp3s0', 'ens192', 'enp0s31f6', 'sda', 'sdb1']),
    host: () => pick(['web01', 'db-primary', 'build-agent-7', 'localhost', 'atlas', 'worker-3b', 'mail', 'titan']),
    thread: () => pick([`main`, `pool-${int(1, 9)}-thread-${int(1, 40)}`, `worker-${int(1, 30)}`, `http-nio-8080-exec-${int(1, 90)}`, `scheduling-1`, `ForkJoinPool-1-worker-${int(1, 9)}`, `Thread-${int(1, 900)}`]),
    sig: () => pick(['SIGTERM', 'SIGKILL', 'SIGHUP']),
    class: () => `${pick(['com.fernway', 'org.quill', 'io.tidepool', 'nl.kade'])}.${svc()}.${pick(['', 'impl.', 'core.', 'web.'])}${Class()}`,
    method: () => pick(['handleRequest', 'load_user', 'doFilter', 'process_batch', 'getOwner', 'tcp_sendmsg', 'do_syscall_64', 'resolveAccount', 'run', 'ext4_map_blocks']),
    file: () => pick(['server.go', 'handlers/user.py', 'worker.rs', 'src/session.ts', 'lib/account.rb', 'main.c']),
    path: () => pick([`/opt/${svc()}/bin/run.sh`, `/etc/${svc()}/config.yaml`, `/usr/lib/python3/${svc()}/${noun()}.py`, `src/${svc()}/${noun()}.test.ts`, `/var/log/${svc()}/${noun()}.log`, `/usr/bin/${verb()}`]),
    Browser: () => pick(['Firefox', 'Chrome', 'Opera', 'Vivaldi', 'curl', 'Dalvik']), Os: () => pick(['Windows', 'Android', 'Linux', 'iPadOS', 'FreeBSD']),
    Product: () => pick([
      () => `${pick(['Walnut', 'Summer', 'Classic', 'Nordic', 'Garden', 'Urban', 'Copper', 'Winter', 'Studio', 'Harbor'])} ${pick(['Lamp', 'Sale', 'Chair', 'Backpack', 'Edition', 'Dashboard', 'Kettle', 'Overview', 'Bundle', 'Manager'])}`,
      () => pick(['Bluetooth', 'Accessories', 'Newsletter', 'Clearance', 'Multi-User System', 'Network Manager', 'Outdoor', 'Kitchen', 'Print Spooler', 'Tiles', 'Volume', 'Agent']),
    ])(),
    seat: () => `${int(1, 60)}${pick([...'ABCDEF'])}`, FlightNo: () => `${pick(['KL', 'SK', 'BA'])}${int(100, 2000)}`,
    idWord: () => pick(['customer', 'account', 'member', 'policy', 'subscriber', 'patient', 'device', 'invoice', 'contract', 'wallet']),
    idKey: () => pick(['customerId', 'account', 'account_no', 'memberNo', 'policy_number', 'loyaltyNo', 'userRef', 'device_id', 'invoice', 'contractId', 'acctRef', 'subscriber', 'patient_id', 'transactionId', 'cust_ref', 'merchantAccount']),
    path1: () => pick(['customers', 'accounts', 'members', 'devices', 'v1/users', 'patients', 'api/invoices']),
    // Values to hide
    ACCOUNT: () => pick([
      () => chars('0123456789', int(6, 12)), () => `${pick(['ACC', 'CU', 'MB', 'POL', 'D', 'KT'])}${pick(['', '-'])}${chars('0123456789', int(5, 11))}`,
      () => `${pick(['cust', 'acct', 'usr', 'dev', 'mbr'])}_${chars('0123456789abcdefghjkmnpqrstuvwxyz', int(6, 14))}`, () => hex(int(9, 24)), () => `C${int(1000, 99999)}`,
    ])(),
    CODE: () => chars('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 5) + int(2, 9),
    PLATE: () => pick([`${chars('ABCDEFGHJKLMNPRSTVWXYZ', 2)}-${int(100, 999)}-${chars('BDFGHJKL', 2)}`, `${chars('ABCDEFGHJKLMNPRSTVWXYZ', 3)} ${int(1000, 9999)}`]),
    NUMBER10: () => chars('123456789', int(8, 10)),
    NUMBER11: () => chars('123456789', int(10, 12)),
    SERVICE: () => `${pick(['mailer', 'report', 'sync', 'svc', 'app', 'batch', 'crm'])}${pick(['-', '_'])}${pick(['bot', 'user', 'sender', 'runner', 'agent', 'writer'])}`,
    NUMBER: () => chars('123456789', int(5, 9)),
    HEX: () => hex(16),
    TRACEPARENT: () => `00-${hex(32)}-${hex(16)}-01`,
    REQUEST: () => pick([`${chars(MIXED, 12)}`, `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`]),
    DEVICE: () => pick([`d-${hex(10)}`, `${chars('ABCDEF0123456789', 12)}`, `${title(pick(FIRST))}s-${pick(['MacBook', 'iPhone', 'Air', 'laptop'])}`]),
    LOGIN: () => pick([
      () => pick(FIRST), () => pick(LAST), () => pick(FIRST)[0]! + pick(LAST), () => `${pick(FIRST)}.${pick(LAST)}`,
      () => `${pick(FIRST)}${int(1, 99)}`, () => `${pick(LAST)}_${pick(FIRST)[0]}`, () => pick(LOGIN_WORDS), () => `${pick(LOGIN_WORDS)}${int(1, 2020)}`,
      () => pick(LAST) + pick(FIRST)[0]!, () => `${pick(['u', 'emp', 'x', 'adm-'])}${int(10000, 999999)}`,
    ])(),
    First: () => title(pick(FIRST)), Last: () => title(pick(LAST)),
    NAME: () => pick([`${title(pick(FIRST))} ${title(pick(LAST))}`, `${title(pick(FIRST))} ${title(pick(LAST))}`, `${title(pick(LAST))}, ${title(pick(FIRST))}`, `${title(pick(FIRST))} ${pick([...'ABJKLMRST'])}. ${title(pick(LAST))}`]),
    CITY: () => pick(CITIES),
    STREET: () => pick([`${int(1, 400)} ${title(pick(LAST))} ${pick(['Street', 'Lane', 'Road'])}`, `${title(pick(LAST))}${pick(['straat', 'gasse', 'weg'])} ${int(1, 200)}`]),
    PHONE: () => pick([`+${int(30, 49)} ${int(20, 99)} ${int(100, 999)} ${int(1000, 9999)}`, `(555) 01${int(0, 9)}-${int(1000, 9999)}`]),
    IP: () => pick(['203.0.113.', '198.51.100.', '10.4.7.', '192.168.12.']) + int(1, 254),
    EMAIL: () => `${pick(FIRST)}.${pick(LAST)}@${pick(['harbor', 'maple'])}.example`,
    PASSWORD: () => pick([`${title(pick(LOGIN_WORDS))}${int(10, 9999)}${pick(['!', '#', '$', ''])}`, `${chars(MIXED, int(9, 16))}`, `${pick(LOGIN_WORDS)}-${pick(LOGIN_WORDS)}-${int(1, 99)}`]),
    SECRET: () => pick([() => chars(MIXED, int(18, 40)), () => hex(32), () => `${chars(MIXED, 20)}.${chars(MIXED, 24)}`])(),
    MAC: () => Array.from({ length: 6 }, () => hex(2)).join(':'),
    QUEUE: () => chars('0123456789ABCDEF', 10),
  };
  const HIDE = /^(?:[A-Z]+\d*|First|Last)$/;
  const EITHER = new Set(['MAC', 'QUEUE']);

  const fill = (template: string) => template.replace(SLOT, (_, slot: string) => {
    const make = slots[slot];
    if (!make) throw new Error(`Unknown slot {${slot}} in ${template}`);
    if (!HIDE.test(slot)) return make();
    return EITHER.has(slot) ? `⟦${make()}⟧` : `«${make()}»`;
  });
  const groups = Object.entries(LOG_GROUPS);
  return Array.from({ length: count }, (_, i) => {
    const [name, templates] = groups[i % groups.length]!;
    // One shape repeated is a table or an access log; mixed shapes are an app log.
    const repeated = random() < 0.25 ? pick(templates) : undefined;
    const text = Array.from({ length: int(1, 4) }, () => fill(repeated ?? pick(templates))).join('\n');
    return { name: `tpl-${name}-${i}.log`, text };
  });
}
