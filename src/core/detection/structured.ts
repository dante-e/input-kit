import type { CustomFieldRule, FindingCategory } from '../types.ts';
import {
  getSensitiveKeyPrefix,
  isSensitiveJsonKey,
  sensitiveAssignmentKey,
} from './rules.ts';
import {
  NON_SECRET_KV_LITERALS,
  isPlaceholderValue,
  normalizeFieldKey,
  normalizeLookupKey,
  sanitizeLabelPrefix,
  type TextSpanMatch,
} from './shared.ts';

function isSqlBindPlaceholder(value: string): boolean {
  return value === '?' || /^\$\d+$/.test(value) || value === '%s';
}

function pushSecret(
  out: TextSpanMatch[],
  start: number,
  value: string,
  labelPrefix: string,
  reason: string,
  customRule?: CustomFieldRule,
  categoryOverride?: FindingCategory,
): void {
  if (value.length === 0 || isPlaceholderValue(value)) return;
  if (!customRule && (NON_SECRET_KV_LITERALS.has(value.toLowerCase()) || isSqlBindPlaceholder(value))) return;
  const category: FindingCategory = customRule ? 'custom_field' : (categoryOverride ?? 'credential');
  out.push({
    start,
    end: start + value.length,
    category,
    severity: 'mask',
    reason,
    matchValue: value,
    lookupKey: normalizeLookupKey(category, value),
    labelPrefix: customRule ? sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD') : labelPrefix,
    userDefined: Boolean(customRule),
  });
}

const TABULAR_PII_COLUMNS: Record<string, string> = {
  applicant: 'NAME',
  nachname: 'NAME', vorname: 'NAME', nom: 'NAME', prenom: 'NAME', prénom: 'NAME', nombre: 'NAME', apellido: 'NAME', apellidos: 'NAME',
  cognome: 'NAME', voornaam: 'NAME', achternaam: 'NAME', imie: 'NAME', nazwisko: 'NAME', employeename: 'NAME', contactname: 'NAME',
  strasse: 'ADDRESS', straße: 'ADDRESS', adresse: 'ADDRESS', direccion: 'ADDRESS', indirizzo: 'ADDRESS', adres: 'ADDRESS', anschrift: 'ADDRESS',
  plz: 'POSTAL', codepostal: 'POSTAL', cap: 'POSTAL', codigopostal: 'POSTAL', ort: 'CITY', ville: 'CITY', ciudad: 'CITY', stadt: 'CITY',
  geburtsdatum: 'DOB', datenaissance: 'DOB', fechanacimiento: 'DOB',
  fullname: 'NAME',
  firstname: 'NAME',
  lastname: 'NAME',
  customername: 'NAME',
  patientname: 'NAME',
  postal: 'POSTAL',
  postalcode: 'POSTAL',
  zip: 'POSTAL',
  zipcode: 'POSTAL',
  postcode: 'POSTAL',
  dob: 'DOB',
  birthdate: 'DOB',
  dateofbirth: 'DOB',
  address: 'ADDRESS',
  billingaddress: 'ADDRESS',
  shippingaddress: 'ADDRESS',
  homeaddress: 'ADDRESS',
  street: 'ADDRESS',
};

function resolveColumnSecret(
  rawCol: string,
  customFieldMap: Map<string, CustomFieldRule>,
  includePiiCols = false,
): { labelPrefix: string; customRule?: CustomFieldRule; category?: FindingCategory } | null {
  const clean = rawCol.trim().replace(/^[`"'[]+|[`"'[\]]+$/g, '');
  if (!clean) return null;
  const norm = normalizeFieldKey(clean);
  const customRule = customFieldMap.get(norm);
  if (customRule) {
    return { labelPrefix: sanitizeLabelPrefix(customRule.labelPrefix, 'FIELD'), customRule };
  }
  const sensitive = sensitiveAssignmentKey(clean, norm);
  if (sensitive) {
    return { labelPrefix: getSensitiveKeyPrefix(sensitive) };
  }
  if (isSensitiveJsonKey(clean)) {
    return { labelPrefix: getSensitiveKeyPrefix(clean) };
  }
  if (/^(?:ca_?)?sin\d*$|^socialinsurance/i.test(norm)) {
    return { labelPrefix: 'SIN', category: 'identifier' };
  }
  if (includePiiCols) {
    const pii = TABULAR_PII_COLUMNS[norm];
    if (pii) return { labelPrefix: pii, category: 'identifier' };
  }
  return null;
}

const PERSON_COLUMN_RE = /^(?:email|emailaddress|phone|phonenumber|dob|birthdate|dateofbirth|ssn|sin|password|passwordhash|postal|postalcode|surname)$/;

/** Like resolveColumnSecret, and `name` is a person when the table also has an email, a birth date or a password. */
/** Parts of an address, private only in a table that also describes a person or a postal code */
const ADDRESS_COLUMN_RE = /^(?:street|streetname|streetnumber|streetno|housenumber|houseno|addressline\d?|town|city)$/;
const POSTAL_COLUMN_RE = /^(?:postalcode|postcode|zip|zipcode)$/;

function resolveTableColumn(columns: string[], index: number, customFieldMap: Map<string, CustomFieldRule>) {
  const resolved = resolveColumnSecret(columns[index]!, customFieldMap, true);
  if (resolved) return resolved;
  const names = columns.map((c) => normalizeFieldKey(c.replace(/[`"'[\]]/g, '').trim()));
  if (ADDRESS_COLUMN_RE.test(names[index]!) && names.some((n) => PERSON_COLUMN_RE.test(n) || POSTAL_COLUMN_RE.test(n))) {
    return { labelPrefix: /^(?:town|city)$/.test(names[index]!) ? 'CITY' : 'ADDRESS', category: 'identifier' as FindingCategory, customRule: undefined };
  }
  if (names[index] !== 'name' || !names.some((n) => PERSON_COLUMN_RE.test(n))) return null;
  return { labelPrefix: 'NAME', category: 'identifier' as FindingCategory, customRule: undefined };
}

const MULTIPART_FIELD_RE =
  /Content-Disposition:[ \t]*form-data;[ \t]*name=(?:"([^"\r\n]{1,64})"|([^\s;"'\r\n]{1,64}))[^\r\n]*\r?\n(?:(?![ \t]*Content-Disposition:)[^\r\n]+\r?\n){0,16}\r?\n((?![ \t]*Content-Disposition:)[\s\S]{1,4096}?)(?=\r?\n(?:--|Content-Disposition:)|$)/gi;

/** HTTP `multipart/form-data` bodies (quoted or unquoted `name=`, single or multiline value up to next `--` boundary). */
export function scanMultipartFields(
  text: string,
  customFieldMap: Map<string, CustomFieldRule>,
  out: TextSpanMatch[],
): void {
  if (!text.includes('form-data')) return;
  MULTIPART_FIELD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MULTIPART_FIELD_RE.exec(text)) !== null) {
    const key = m[1] ?? m[2]!;
    const rawVal = m[3]!;
    const value = rawVal.trim();
    if (!value || value.startsWith('--')) continue;
    const resolved = resolveColumnSecret(key, customFieldMap);
    if (!resolved) continue;
    const bodyOffset = m.index + m[0].length - rawVal.length;
    const lead = rawVal.length - rawVal.trimStart().length;
    pushSecret(
      out,
      bodyOffset + lead,
      value,
      resolved.labelPrefix,
      `Multipart form field "${key}" detected`,
      resolved.customRule,
    );
  }
}

const PHP_VAR_DUMP_RE =
  /\[["']?([A-Za-z_][\w.-]{1,63})["']?\][ \t]*=>[ \t]*\r?\n[ \t]*&?string\(\d+\)[ \t]*"([^"\r\n]+)"/g;

/** PHP `var_dump` output: `["password"]=>\n  string(12) "Php!Secret99"`. */
export function scanPhpVarDump(
  text: string,
  customFieldMap: Map<string, CustomFieldRule>,
  out: TextSpanMatch[],
): void {
  if (!text.includes('=>') || !text.includes('string(')) return;
  PHP_VAR_DUMP_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PHP_VAR_DUMP_RE.exec(text)) !== null) {
    const key = m[1]!;
    const value = m[2]!;
    const resolved = resolveColumnSecret(key, customFieldMap);
    if (!resolved) continue;
    const valStart = m.index + m[0].length - value.length - 1;
    pushSecret(
      out,
      valStart,
      value,
      resolved.labelPrefix,
      `PHP var_dump field "${key}" detected`,
      resolved.customRule,
    );
  }
}

const YAML_BLOCK_HEADER_RE =
  /^([ \t]*)([A-Za-z_][\w.-]{1,63}):[ \t]*(?:&[A-Za-z0-9_-]+[ \t]*)?([|>][+-]?\d*)?[ \t]*(?:#[^\r\n]*)?$/gm;
const YAML_QUOTED_SCALAR_RE = /^(?:"([^"\r\n]+)"|'((?:''|[^'\r\n])+)')(?:[ \t]+#[^\r\n]*)?$/;
const K8S_SECRET_SECTION_RE = /^(data|stringData):[ \t]*(?:#[^\r\n]*)?$/gm;

/** Strip an unquoted trailing `# comment` from a YAML scalar value. */
function stripYamlInlineComment(raw: string): string {
  let inQuote = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inQuote) {
      if (ch === '\\' && inQuote === '"' && i + 1 < raw.length) {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = '';
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '#' && (i === 0 || raw[i - 1] === ' ' || raw[i - 1] === '\t')) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

/** YAML multiline block scalars (`|`, `>`, `|-`, `|+`), next-line quoted scalars, and per-document K8s `kind: Secret` `data:` blocks. */
export function scanYamlStructures(
  text: string,
  customFieldMap: Map<string, CustomFieldRule>,
  out: TextSpanMatch[],
): void {
  if (!text.includes(':') || !text.includes('\n')) return;

  // 1. Multiline block scalars & next-line quoted scalars under sensitive keys
  YAML_BLOCK_HEADER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = YAML_BLOCK_HEADER_RE.exec(text)) !== null) {
    const indentLen = m[1]!.length;
    const key = m[2]!;
    const indicator = m[3];
    const resolved = resolveColumnSecret(key, customFieldMap);
    if (!resolved) continue;

    let cursor = m.index + m[0].length;
    if (text[cursor] === '\r') cursor++;
    if (text[cursor] === '\n') cursor++;
    if (cursor >= text.length) continue;

    if (indicator) {
      let blockStart = -1;
      let blockEnd = -1;
      let pos = cursor;
      while (pos < text.length) {
        let nl = text.indexOf('\n', pos);
        if (nl === -1) nl = text.length;
        const rawLine = text.slice(pos, nl).replace(/\r$/, '');
        if (rawLine.trim().length === 0) {
          pos = nl + 1;
          continue;
        }
        const lineIndent = rawLine.length - rawLine.trimStart().length;
        if (lineIndent <= indentLen) break;
        if (blockStart === -1) blockStart = pos + lineIndent;
        blockEnd = pos + rawLine.trimEnd().length;
        pos = nl + 1;
      }
      if (blockStart !== -1 && blockEnd > blockStart) {
        const value = text.slice(blockStart, blockEnd);
        pushSecret(
          out,
          blockStart,
          value,
          resolved.labelPrefix,
          `YAML block scalar "${key}" detected`,
          resolved.customRule,
        );
      }
    } else {
      let nl = text.indexOf('\n', cursor);
      if (nl === -1) nl = text.length;
      const rawLine = text.slice(cursor, nl).replace(/\r$/, '');
      const lineIndent = rawLine.length - rawLine.trimStart().length;
      const trimmed = rawLine.trim();
      const qm = lineIndent > indentLen ? YAML_QUOTED_SCALAR_RE.exec(trimmed) : null;
      if (qm) {
        const inner = qm[1] ?? qm[2]!;
        const valStart = cursor + lineIndent + 1;
        pushSecret(
          out,
          valStart,
          inner,
          resolved.labelPrefix,
          `YAML next-line scalar "${key}" detected`,
          resolved.customRule,
        );
      }
    }
  }

  // 2. Per-document Kubernetes `kind: Secret` -> top-level `data:` / `stringData:` entries
  if (/\bkind:[ \t]*Secret\b/.test(text)) {
    const docStarts: number[] = [0];
    const sepRe = /^---[ \t]*$/gm;
    while ((m = sepRe.exec(text)) !== null) {
      docStarts.push(m.index + m[0].length);
    }
    docStarts.push(text.length);

    for (let d = 0; d < docStarts.length - 1; d++) {
      const docStart = docStarts[d]!;
      const docEnd = docStarts[d + 1]!;
      const doc = text.slice(docStart, docEnd);
      if (!/^kind:[ \t]*Secret[ \t]*(?:#[^\r\n]*)?$/m.test(doc)) continue;

      K8S_SECRET_SECTION_RE.lastIndex = 0;
      while ((m = K8S_SECRET_SECTION_RE.exec(doc)) !== null) {
        let pos = docStart + m.index + m[0].length;
        if (text[pos] === '\r') pos++;
        if (text[pos] === '\n') pos++;
        while (pos < docEnd) {
          let nl = text.indexOf('\n', pos);
          if (nl === -1 || nl > docEnd) nl = docEnd;
          const rawLine = text.slice(pos, nl).replace(/\r$/, '');
          if (rawLine.trim().length === 0 || rawLine.trimStart().startsWith('#')) {
            pos = nl + 1;
            continue;
          }
          const lineIndent = rawLine.length - rawLine.trimStart().length;
          if (lineIndent === 0) break;
          const kv = /^[ \t]*([A-Za-z0-9_.-]+):[ \t]+(.+)$/.exec(rawLine);
          if (kv) {
            const afterColonIdx = rawLine.indexOf(':', lineIndent) + 1;
            const rawTail = rawLine.slice(afterColonIdx);
            const leadWs = rawTail.length - rawTail.trimStart().length;
            let val = stripYamlInlineComment(rawTail.trimStart());
            let valOffset = afterColonIdx + leadWs;
            if (
              val.length >= 2 &&
              ((val[0] === '"' && val[val.length - 1] === '"') ||
                (val[0] === "'" && val[val.length - 1] === "'"))
            ) {
              val = val.slice(1, -1);
              valOffset += 1;
            }
            if (
              val.length >= 4 &&
              !/^\d+[ \t]+bytes?$/i.test(val) &&
              !val.startsWith('-----BEGIN ') &&
              !val.startsWith('|') &&
              !val.startsWith('>')
            ) {
              pushSecret(out, pos + valOffset, val, 'SECRET', `Kubernetes Secret "${kv[1]}" value detected`);
            }
          }
          pos = nl + 1;
        }
      }
    }
  }
}

const SQL_DDL_PASS_RE =
  /\b(?:WITH[ \t]+PASSWORD|IDENTIFIED[ \t]+BY|SET[ \t]+PASSWORD(?:[ \t]+FOR[ \t]+[^\r\n=]{1,80})?[ \t]*=)[ \t]*('(?:''|[^'\r\n])+'|"(?:""|[^"\r\n])+"|[^\s;,)?]+)/gi;
const REDIS_QUOTED_AUTH_RE =
  /(?:"AUTH"|'AUTH')[ \t]+(?:(?:"[^"\r\n]+"|'[^'\r\n]+')[ \t]+)?(?:"([^"\r\n]+)"|'([^'\r\n]+)')/g;
const REDIS_ACL_PASS_RE = /\bACL[ \t]+SETUSER\b[^\r\n]*?>([^\s"'\r\n]+)/gi;
const REDIS_ACL_QUOTED_PASS_RE = /"ACL"[ \t]+"SETUSER"[^\r\n]*?">([^"\r\n]+)"/gi;
const REDIS_CONFIG_PASS_RE =
  /(?:"CONFIG"|'CONFIG'|\bCONFIG\b)[ \t]+(?:"SET"|'SET'|\bSET\b)[ \t]+(?:"(?:requirepass|masterauth)"|'(?:requirepass|masterauth)'|\b(?:requirepass|masterauth)\b)[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'\r\n]+))/gi;
const PHP_MYSQLI_CONNECT_RE =
  /\bmysqli?_connect[ \t]*\([^,\r\n]+,[^,\r\n]+,[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)')/g;
const SQL_AES_KEY_RE =
  /\bAES_(?:EN|DE)CRYPT[ \t]*\([^,\r\n]+,[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)')/gi;
const PG_DETAIL_KEY_HEAD_RE = /\bKey[ \t]*\(([^()\r\n]{1,300})\)[ \t]*=[ \t]*\(/g;
const PG_DETAIL_PARAMS_RE = /\bDETAIL:[ \t]+parameters:[ \t]+([^\r\n]+)/g;
const SQL_INSERT_RE =
  /\bINSERT[ \t]+INTO[ \t]+[`"\w.]+[ \t]*\(([^()]{1,400})\)\s{1,8}VALUES\s{0,8}\(([^()]{1,400})\)/gi;

/** Quote-, escape-, and nested-bracket-aware comma splitter for SQL tuples and JSON arrays. */
function splitSqlValues(raw: string): Array<{ text: string; start: number; end: number }> {
  const parts: Array<{ text: string; start: number; end: number }> = [];
  let i = 0;
  const n = raw.length;
  while (i < n) {
    while (i < n && (raw[i] === ' ' || raw[i] === '\t' || raw[i] === '\r' || raw[i] === '\n')) i++;
    if (i >= n) break;
    const first = raw[i];
    if (first === "'" || first === '"') {
      const quote = first;
      const valStart = i + 1;
      i++;
      while (i < n) {
        if (raw[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (raw[i] === quote && raw[i + 1] === quote) {
          i += 2;
          continue;
        }
        if (raw[i] === quote) break;
        i++;
      }
      const valEnd = i;
      parts.push({ text: raw.slice(valStart, valEnd), start: valStart, end: valEnd });
      if (i < n && raw[i] === quote) i++;
      while (i < n && raw[i] !== ',') i++;
      if (i < n && raw[i] === ',') i++;
    } else {
      const valStart = i;
      let depth = 0;
      let inQ = '';
      while (i < n) {
        const ch = raw[i]!;
        if (inQ) {
          if (ch === '\\' && i + 1 < n) {
            i += 2;
            continue;
          }
          if (ch === inQ) inQ = '';
        } else if (ch === '"' || ch === "'") {
          inQ = ch;
        } else if (ch === '(' || ch === '[' || ch === '{') {
          depth++;
        } else if (ch === ')' || ch === ']' || ch === '}') {
          if (depth > 0) depth--;
        } else if (ch === ',' && depth === 0) {
          break;
        }
        i++;
      }
      let valEnd = i;
      while (valEnd > valStart && (raw[valEnd - 1] === ' ' || raw[valEnd - 1] === '\t')) valEnd--;
      parts.push({ text: raw.slice(valStart, valEnd), start: valStart, end: valEnd });
      if (i < n && raw[i] === ',') i++;
    }
  }
  return parts;
}

/** Find matching closing delimiter (`)` or `]`) respecting quotes and nesting. */
function findBalancedClose(text: string, openIdx: number, openCh: string, closeCh: string, maxLen: number): number {
  let depth = 0;
  let inQ = '';
  const limit = Math.min(text.length, openIdx + maxLen);
  for (let i = openIdx; i < limit; i++) {
    const ch = text[i]!;
    if (inQ) {
      if (ch === '\\' && i + 1 < limit) {
        i++;
        continue;
      }
      if (ch === inQ && text[i + 1] === inQ) {
        i++;
        continue;
      }
      if (ch === inQ) inQ = '';
    } else if (ch === '"' || ch === "'") {
      inQ = ch;
    } else if (ch === openCh) {
      depth++;
    } else if (ch === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Database, SQL, Redis, PostgreSQL DETAIL, Hibernate, SQLAlchemy, and Prisma parameter secrets. */
export function scanDatabaseSecrets(
  text: string,
  customFieldMap: Map<string, CustomFieldRule>,
  out: TextSpanMatch[],
): void {
  let m: RegExpExecArray | null;

  // 1. SQL DDL/auth password clauses: WITH PASSWORD '...', IDENTIFIED BY '...', SET PASSWORD ... = '...'
  if (/PASSWORD|IDENTIFIED/i.test(text)) {
    SQL_DDL_PASS_RE.lastIndex = 0;
    while ((m = SQL_DDL_PASS_RE.exec(text)) !== null) {
      const raw = m[1]!;
      let value = raw;
      let start = m.index + m[0].length - raw.length;
      if (
        raw.length >= 2 &&
        ((raw[0] === "'" && raw[raw.length - 1] === "'") ||
          (raw[0] === '"' && raw[raw.length - 1] === '"'))
      ) {
        value = raw.slice(1, -1);
        start += 1;
      }
      pushSecret(out, start, value, 'PASSWORD', 'SQL password clause detected');
    }
  }

  // 1b. PHP mysqli_connect / mysql_connect 3rd arg password & MySQL AES_ENCRYPT/AES_DECRYPT 2nd arg key
  if (text.includes('_connect(')) {
    PHP_MYSQLI_CONNECT_RE.lastIndex = 0;
    while ((m = PHP_MYSQLI_CONNECT_RE.exec(text)) !== null) {
      const val = m[1] ?? m[2]!;
      const start = m.index + m[0].length - val.length - 1;
      pushSecret(out, start, val, 'PASSWORD', 'PHP database connect password detected');
    }
  }
  if (/AES_(?:EN|DE)CRYPT/i.test(text)) {
    SQL_AES_KEY_RE.lastIndex = 0;
    while ((m = SQL_AES_KEY_RE.exec(text)) !== null) {
      const val = m[1] ?? m[2]!;
      const start = m.index + m[0].length - val.length - 1;
      pushSecret(out, start, val, 'SECRET', 'SQL AES encryption key detected');
    }
  }

  // 2. Redis AUTH (MONITOR quoted `"AUTH"` only), ACL SETUSER >pw, CONFIG SET requirepass/masterauth
  if (text.includes('"AUTH"') || text.includes("'AUTH'") || text.includes('SETUSER') || /requirepass|masterauth/i.test(text)) {
    REDIS_QUOTED_AUTH_RE.lastIndex = 0;
    while ((m = REDIS_QUOTED_AUTH_RE.exec(text)) !== null) {
      const value = m[1] ?? m[2];
      if (!value) continue;
      const start = m.index + m[0].length - value.length - 1;
      pushSecret(out, start, value, 'PASSWORD', 'Redis AUTH credential detected');
    }
    for (const re of [REDIS_ACL_PASS_RE, REDIS_ACL_QUOTED_PASS_RE]) {
      re.lastIndex = 0;
      while ((m = re.exec(text)) !== null) {
        const value = m[1]!;
        const start = m.index + m[0].lastIndexOf(value);
        pushSecret(out, start, value, 'PASSWORD', 'Redis ACL password detected');
      }
    }
    REDIS_CONFIG_PASS_RE.lastIndex = 0;
    while ((m = REDIS_CONFIG_PASS_RE.exec(text)) !== null) {
      const quoted = m[1] ?? m[2];
      const value = quoted ?? m[3];
      if (!value) continue;
      const start = m.index + m[0].length - value.length - (quoted !== undefined ? 1 : 0);
      pushSecret(out, start, value, 'PASSWORD', 'Redis CONFIG password detected');
    }
  }

  // 3. PostgreSQL `DETAIL: Key (col1, col2)=(val1, val2)` (supports nested parens inside password values)
  if (text.includes('Key (')) {
    PG_DETAIL_KEY_HEAD_RE.lastIndex = 0;
    while ((m = PG_DETAIL_KEY_HEAD_RE.exec(text)) !== null) {
      const cols = m[1]!.split(',');
      const openParen = m.index + m[0].length - 1;
      const closeParen = findBalancedClose(text, openParen, '(', ')', 800);
      if (closeParen === -1) continue;
      const valsRaw = text.slice(openParen + 1, closeParen);
      const vals = splitSqlValues(valsRaw);
      if (vals.length !== cols.length) continue;
      for (let i = 0; i < cols.length; i++) {
        const resolved = resolveColumnSecret(cols[i]!, customFieldMap);
        if (!resolved) continue;
        const val = vals[i]!;
        pushSecret(
          out,
          openParen + 1 + val.start,
          val.text,
          resolved.labelPrefix,
          `PostgreSQL DETAIL column "${cols[i]!.trim()}" detected`,
          resolved.customRule,
        );
      }
    }
  }

  // 4. PostgreSQL `DETAIL: parameters: $1 = '...', $2 = '...'` paired with preceding SQL `col = $N` or multiline `INSERT`
  if (text.includes('parameters:')) {
    PG_DETAIL_PARAMS_RE.lastIndex = 0;
    while ((m = PG_DETAIL_PARAMS_RE.exec(text)) !== null) {
      const lookback = text.slice(Math.max(0, m.index - 1024), m.index);
      const paramToCol = new Map<number, string>();
      const eqRe = /\b([A-Za-z_][\w.]{0,63})[ \t]*=[ \t]*\$(\d+)\b/g;
      let em: RegExpExecArray | null;
      while ((em = eqRe.exec(lookback)) !== null) {
        const col = em[1]!.slice(em[1]!.lastIndexOf('.') + 1);
        paramToCol.set(Number(em[2]), col);
      }
      SQL_INSERT_RE.lastIndex = 0;
      let im: RegExpExecArray | null;
      while ((im = SQL_INSERT_RE.exec(lookback)) !== null) {
        const cols = im[1]!.split(',');
        const placeholders = im[2]!.split(',');
        for (let i = 0; i < Math.min(cols.length, placeholders.length); i++) {
          const pm = /\$(\d+)/.exec(placeholders[i]!);
          if (pm) paramToCol.set(Number(pm[1]), cols[i]!);
        }
      }
      if (paramToCol.size === 0) continue;

      const paramsStr = m[1]!;
      const paramsOffset = m.index + m[0].length - paramsStr.length;
      const bindRe = /\$(\d+)[ \t]*=[ \t]*'((?:''|[^'\r\n])*)'/g;
      let bm: RegExpExecArray | null;
      while ((bm = bindRe.exec(paramsStr)) !== null) {
        const col = paramToCol.get(Number(bm[1]));
        if (!col) continue;
        const resolved = resolveColumnSecret(col, customFieldMap);
        if (!resolved) continue;
        const val = bm[2]!;
        const valStart = paramsOffset + bm.index + bm[0].length - val.length - 1;
        pushSecret(
          out,
          valStart,
          val,
          resolved.labelPrefix,
          `PostgreSQL bound parameter "${col.trim()}" detected`,
          resolved.customRule,
        );
      }
    }
  }

  // 5. SQL INSERT (single or multiline) + SQLAlchemy single/batch tuples + Prisma `/* params: [...] */`
  if (/INSERT[ \t]+INTO/i.test(text)) {
    SQL_INSERT_RE.lastIndex = 0;
    while ((m = SQL_INSERT_RE.exec(text)) !== null) {
      const cols = m[1]!.split(',');
      const valuesRaw = m[2]!;
      const valuesOffset = m.index + m[0].lastIndexOf('(') + 1;

      const inlineVals = splitSqlValues(valuesRaw);
      const isPlaceholderList =
        inlineVals.length > 0 && inlineVals.every((v) => isSqlBindPlaceholder(v.text));

      if (!isPlaceholderList && inlineVals.length === cols.length) {
        const emitRow = (rowVals: Array<{ text: string; start: number; end: number }>, baseOff: number): void => {
          for (let i = 0; i < cols.length; i++) {
            const resolved = resolveTableColumn(cols, i, customFieldMap);
            if (!resolved) continue;
            const val = rowVals[i]!;
            pushSecret(
              out,
              baseOff + val.start,
              val.text,
              resolved.labelPrefix,
              `SQL INSERT column "${cols[i]!.trim()}" detected`,
              resolved.customRule,
            );
          }
        };
        emitRow(inlineVals, valuesOffset);
        // Support multi-row INSERT ... VALUES (...), (...), (...)
        let rowPos = m.index + m[0].length;
        for (let extra = 0; extra < 64; extra++) {
          const nextTuple = /^[ \t]*,\s*\(/.exec(text.slice(rowPos, rowPos + 64));
          if (!nextTuple) break;
          const openParen = rowPos + nextTuple[0].length - 1;
          const closeParen = findBalancedClose(text, openParen, '(', ')', 800);
          if (closeParen === -1) break;
          const nextVals = splitSqlValues(text.slice(openParen + 1, closeParen));
          if (nextVals.length !== cols.length) break;
          emitRow(nextVals, openParen + 1);
          rowPos = closeParen + 1;
        }
        continue;
      }

      if (isPlaceholderList) {
        const afterStart = m.index + m[0].length;
        const after = text.slice(afterStart, afterStart + 1024);
        // 5b. Prisma `/* params: [...] */` on the same statement line (quote- and bracket-aware!)
        const prismaHead = /^[^\r\n]{0,64}\/\*[ \t]*params:[ \t]*\[/.exec(after);
        if (prismaHead) {
          const openBracket = afterStart + prismaHead.index + prismaHead[0].length - 1;
          const closeBracket = findBalancedClose(text, openBracket, '[', ']', 1024);
          if (closeBracket !== -1) {
            const pVals = splitSqlValues(text.slice(openBracket + 1, closeBracket));
            if (pVals.length === cols.length) {
              for (let i = 0; i < cols.length; i++) {
                const resolved = resolveColumnSecret(cols[i]!, customFieldMap);
                if (!resolved) continue;
                const val = pVals[i]!;
                pushSecret(
                  out,
                  openBracket + 1 + val.start,
                  val.text,
                  resolved.labelPrefix,
                  `Prisma bound parameter "${cols[i]!.trim()}" detected`,
                  resolved.customRule,
                );
              }
            }
          }
          continue;
        }
        // 5c. SQLAlchemy next-line single tuple OR batch list `[('a','b'), ('c','d')]`
        const nlIdx = after.indexOf('\n');
        if (nlIdx !== -1) {
          const lineStart = afterStart + nlIdx + 1;
          const lineEndIdx = text.indexOf('\n', lineStart);
          const lineEnd = lineEndIdx === -1 ? Math.min(text.length, lineStart + 1024) : Math.min(lineEndIdx, lineStart + 1024);
          let scanPos = lineStart;
          while (scanPos < lineEnd) {
            const openParen = text.indexOf('(', scanPos);
            if (openParen === -1 || openParen >= lineEnd) break;
            const closeParen = findBalancedClose(text, openParen, '(', ')', lineEnd - openParen);
            if (closeParen === -1) break;
            const tVals = splitSqlValues(text.slice(openParen + 1, closeParen));
            if (tVals.length === cols.length) {
              for (let i = 0; i < cols.length; i++) {
                const resolved = resolveColumnSecret(cols[i]!, customFieldMap);
                if (!resolved) continue;
                const val = tVals[i]!;
                pushSecret(
                  out,
                  openParen + 1 + val.start,
                  val.text,
                  resolved.labelPrefix,
                  `SQLAlchemy bound parameter "${cols[i]!.trim()}" detected`,
                  resolved.customRule,
                );
              }
            }
            scanPos = closeParen + 1;
          }
        }
      }
    }
  }

  // 5d. Prisma `/* params: [...] */` on SELECT / UPDATE / DELETE (`WHERE col = $1 AND ...`)
  if (text.includes('params:')) {
    const prismaHeadRe = /\/\*[ \t]*params:[ \t]*\[/g;
    let pm: RegExpExecArray | null;
    while ((pm = prismaHeadRe.exec(text)) !== null) {
      const lookback = text.slice(Math.max(0, pm.index - 1024), pm.index);
      const paramToCol = new Map<number, string>();
      const eqRe = /\b([A-Za-z_][\w.]{0,63})[ \t]*=[ \t]*\$(\d+)\b/g;
      let em: RegExpExecArray | null;
      while ((em = eqRe.exec(lookback)) !== null) {
        const col = em[1]!.slice(em[1]!.lastIndexOf('.') + 1);
        paramToCol.set(Number(em[2]), col);
      }
      if (paramToCol.size === 0) continue;
      const openBracket = pm.index + pm[0].length - 1;
      const closeBracket = findBalancedClose(text, openBracket, '[', ']', 1024);
      if (closeBracket === -1) continue;
      const pVals = splitSqlValues(text.slice(openBracket + 1, closeBracket));
      for (const [paramNum, col] of paramToCol) {
        const val = pVals[paramNum - 1];
        if (!val) continue;
        const resolved = resolveColumnSecret(col, customFieldMap);
        if (!resolved) continue;
        pushSecret(
          out,
          openBracket + 1 + val.start,
          val.text,
          resolved.labelPrefix,
          `Prisma bound parameter "${col.trim()}" detected`,
          resolved.customRule,
        );
      }
    }
  }

  // 6. Hibernate `binding parameter [N]` / `(N:TYPE) <- [val]` across single- or multi-line SQL statements (SELECT/UPDATE/INSERT)
  if (text.includes('binding parameter')) {
    const lines = text.split('\n');
    let lineOffset = 0;
    let activeParamCols = new Map<number, string>();
    let nextParamIdx = 1;
    for (const rawLine of lines) {
      if (/\b(?:Hibernate:|SELECT|INSERT|UPDATE|DELETE)\b/i.test(rawLine)) {
        activeParamCols = new Map<number, string>();
        nextParamIdx = 1;
      }
      const insMatch = /\binsert[ \t]+into[ \t]+[`"\w.]+[ \t]*\(([^()]{1,400})\)[ \t]*values[ \t]*\(([^()]{1,400})\)/i.exec(rawLine);
      if (insMatch) {
        const cols = insMatch[1]!.split(',');
        const placeholders = insMatch[2]!.split(',');
        for (let i = 0; i < Math.min(cols.length, placeholders.length); i++) {
          if (placeholders[i]!.trim() === '?') {
            activeParamCols.set(nextParamIdx++, cols[i]!.trim());
          }
        }
      } else if (rawLine.includes('?') && /\b(?:where|set|values|and|or)\b/i.test(rawLine)) {
        const qRe = /\b([A-Za-z_][\w.]{0,63})[ \t]*=[ \t]*\?/g;
        let qm: RegExpExecArray | null;
        while ((qm = qRe.exec(rawLine)) !== null) {
          const col = qm[1]!.slice(qm[1]!.lastIndexOf('.') + 1);
          activeParamCols.set(nextParamIdx++, col);
        }
      }
      const bind =
        /binding parameter (?:\[(\d+)\] as \[[^\]]+\] -|\((\d+):[^)]+\) <-) \[([^\]\r\n]+)\]/.exec(rawLine);
      if (bind) {
        const paramNum = Number(bind[1] ?? bind[2]);
        const value = bind[3]!;
        const col = activeParamCols.get(paramNum);
        const resolved = col ? resolveColumnSecret(col, customFieldMap) : null;
        if (resolved) {
          const valStart = lineOffset + bind.index + bind[0].length - value.length - 1;
          pushSecret(
            out,
            valStart,
            value,
            resolved.labelPrefix,
            `Hibernate bound parameter "${col}" detected`,
            resolved.customRule,
          );
        }
      }
      lineOffset += rawLine.length + 1;
    }
  }
}

/** Parse one CSV/TSV/semicolon record starting at `pos`, handling quoted embedded newlines. */
function readDelimitedRecord(
  text: string,
  startPos: number,
  delim: ',' | '\t' | ';',
): { cells: Array<{ text: string; start: number; end: number }>; nextPos: number } {
  const cells: Array<{ text: string; start: number; end: number }> = [];
  let i = startPos;
  const n = text.length;
  while (i <= n) {
    if (i < n && delim !== '\t' && text[i] === '"') {
      const valStart = i + 1;
      i++;
      while (i < n) {
        if (text[i] === '"' && text[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (text[i] === '"') break;
        i++;
      }
      cells.push({ text: text.slice(valStart, i), start: valStart, end: i });
      if (i < n && text[i] === '"') i++;
      if (i < n && text[i] === delim) {
        i++;
        continue;
      }
      if (i < n && text[i] === '\r') i++;
      if (i < n && text[i] === '\n') i++;
      return { cells, nextPos: i };
    }
    const start = i;
    while (i < n && text[i] !== delim && text[i] !== '\n' && text[i] !== '\r') i++;
    cells.push({ text: text.slice(start, i), start, end: i });
    if (i < n && text[i] === delim) {
      i++;
      continue;
    }
    if (i < n && text[i] === '\r') i++;
    if (i < n && text[i] === '\n') i++;
    return { cells, nextPos: i };
  }
  return { cells, nextPos: i };
}

const PG_COPY_HEADER_RE = /^COPY[ \t]+[`"\w.]+[ \t]*\(([^()\r\n]{1,400})\)[ \t]+FROM[ \t]+stdin;/i;
const VAULT_TABLE_HEADER_RE = /^[ \t]*Key[ \t]{2,}Value[ \t]*\r?\n[ \t]*-{3,}[ \t]{2,}-{3,}[ \t]*$/gm;

interface Cell {
  text: string;
  start: number;
  end: number;
}

const COLUMN_NAME_RE = /^[A-Za-z_][A-Za-z0-9_ .-]{0,80}$/;
/** Text before the first column when a table follows on the same line: `payload=id,name,sin` or `<pre>id,name,sin` */
const BEFORE_HEADER_RE = /^.*[=:>"'(\[\s](?=[A-Za-z_][\w.-]{0,80}$)/s;

/** The header of an SAP Commerce import file: `INSERT_UPDATE Address;&id;owner(uid)[unique=true];streetname` */
const IMPEX_HEADER_RE = /^[ \t]*(?:INSERT|UPDATE|INSERT_UPDATE|REMOVE)[ \t]+\w+(?:\[[^\]\r\n]*\])?[ \t]*;/;

/** Column names without the modifiers: `streetname` for `streetname[unique=true]` */
const impexColumns = (cells: Cell[]): Cell[] =>
  cells.map((cell, i) => ({ ...cell, text: i === 0 ? '' : cell.text.replace(/[[(].*$/, '').replace(/^[ \t]*[&@]/, '').trim() }));

/** The column names of a header row, without the text before them. */
function headerColumns(cells: Cell[]): Cell[] | undefined {
  if (cells.length < 2 || cells.length > 60) return undefined;
  let first = cells.length;
  while (first > 0 && COLUMN_NAME_RE.test(cells[first - 1]!.text.trim())) first--;
  if (first === 0) return cells;
  const cell = cells[first - 1]!;
  const before = BEFORE_HEADER_RE.exec(cell.text)?.[0].length;
  // Two words with a comma between them are more often prose.
  if (before === undefined || cells.length - first < 2) return undefined;
  return [{ ...cell, text: cell.text.slice(before), start: cell.start + before }, ...cells.slice(first)];
}

/** CSV, TSV, `;`-delimited CSV, PG `COPY`, and Vault tables. */
export function scanTabularSecrets(
  text: string,
  customFieldMap: Map<string, CustomFieldRule>,
  out: TextSpanMatch[],
): void {
  if (!text.includes('\n')) return;

  // 0. Vault-style 2-column CLI table: `Key   Value\n---   -----\napi_key   vlt_...`
  if (text.includes('Key') && text.includes('Value') && text.includes('---')) {
    VAULT_TABLE_HEADER_RE.lastIndex = 0;
    let vm: RegExpExecArray | null;
    while ((vm = VAULT_TABLE_HEADER_RE.exec(text)) !== null) {
      let pos = vm.index + vm[0].length;
      if (text[pos] === '\r') pos++;
      if (text[pos] === '\n') pos++;
      while (pos < text.length) {
        let nl = text.indexOf('\n', pos);
        if (nl === -1) nl = text.length;
        const rawLine = text.slice(pos, nl).replace(/\r$/, '');
        if (rawLine.trim().length === 0) break;
        const row = /^[ \t]*([A-Za-z_][A-Za-z0-9_.-]{1,63})[ \t]{2,}(.+?)[ \t]*$/.exec(rawLine);
        if (!row) break;
        const resolved = resolveColumnSecret(row[1]!, customFieldMap);
        if (resolved) {
          const valStart = pos + rawLine.indexOf(row[2]!, row[1]!.length);
          pushSecret(
            out,
            valStart,
            row[2]!,
            resolved.labelPrefix,
            `CLI table field "${row[1]}" detected`,
            resolved.customRule,
          );
        }
        pos = nl + 1;
      }
    }
  }

  let pos = 0;
  const n = text.length;
  while (pos < n) {
    let nl = text.indexOf('\n', pos);
    if (nl === -1) nl = n;
    const rawHeader = text.slice(pos, nl).replace(/\r$/, '');
    const nextLinePos = nl < n ? nl + 1 : n;
    if (rawHeader.length === 0 || rawHeader.length > 768) {
      pos = nextLinePos;
      continue;
    }

    // 1. PostgreSQL `COPY tbl (c1, c2, ...) FROM stdin;`
    const copyMatch = PG_COPY_HEADER_RE.exec(rawHeader);
    if (copyMatch) {
      const cols = copyMatch[1]!.split(',');
      const sensitiveCols = new Map<number, { col: string; labelPrefix: string; customRule?: CustomFieldRule }>();
      for (let c = 0; c < cols.length; c++) {
        const resolved = resolveColumnSecret(cols[c]!, customFieldMap);
        if (resolved) sensitiveCols.set(c, { col: cols[c]!.trim(), ...resolved });
      }
      pos = nextLinePos;
      if (sensitiveCols.size > 0) {
        while (pos < n) {
          let rNl = text.indexOf('\n', pos);
          if (rNl === -1) rNl = n;
          const row = text.slice(pos, rNl).replace(/\r$/, '');
          if (row === '\\.' || row.length === 0) {
            pos = rNl < n ? rNl + 1 : n;
            break;
          }
          const rec = readDelimitedRecord(text, pos, '\t');
          if (rec.cells.length !== cols.length) break;
          for (const [colIdx, info] of sensitiveCols) {
            const cell = rec.cells[colIdx]!;
            if (!cell.text || cell.text === '\\N') continue;
            pushSecret(
              out,
              cell.start,
              cell.text,
              info.labelPrefix,
              `PostgreSQL COPY column "${info.col}" detected`,
              info.customRule,
            );
          }
          pos = rec.nextPos;
        }
      }
      continue;
    }

    // 2. CSV, TSV, or `;`-delimited header row
    const isImpex = IMPEX_HEADER_RE.test(rawHeader);
    const delim: ',' | '\t' | ';' | null = isImpex
      ? ';'
      : rawHeader.includes('\t')
      ? '\t'
      : rawHeader.includes(',')
        ? ','
        : rawHeader.includes(';')
          ? ';'
          : null;
    if (!delim) {
      pos = nextLinePos;
      continue;
    }
    const headerRec = readDelimitedRecord(text, pos, delim);
    const headerCells = isImpex ? impexColumns(headerRec.cells) : headerColumns(headerRec.cells);
    if (!headerCells) {
      pos = nextLinePos;
      continue;
    }

    const sensitiveCols = new Map<
      number,
      { col: string; labelPrefix: string; customRule?: CustomFieldRule; category?: FindingCategory }
    >();
    const columnNames = headerCells.map((c) => c.text);
    for (let c = 0; c < headerCells.length; c++) {
      const colName = headerCells[c]!.text.trim();
      const resolved = resolveTableColumn(columnNames, c, customFieldMap);
      if (resolved) sensitiveCols.set(c, { col: colName, ...resolved });
    }
    if (sensitiveCols.size === 0) {
      pos = nextLinePos;
      continue;
    }

    pos = headerRec.nextPos;
    let consecutiveBlanks = 0;
    while (pos < n) {
      let peekNl = text.indexOf('\n', pos);
      if (peekNl === -1) peekNl = n;
      const peekLine = text.slice(pos, peekNl).replace(/\r$/, '');
      if (peekLine.trim().length === 0) {
        consecutiveBlanks++;
        if (consecutiveBlanks > 1) break;
        pos = peekNl < n ? peekNl + 1 : n;
        continue;
      }
      consecutiveBlanks = 0;
      if (
        delim === ',' &&
        (/^(?:\d{4}-\d{2}-\d{2}[T ]|(?:INFO|WARN|ERROR|DEBUG|TRACE|LOG|DETAIL|prisma:)|(?:INSERT|SELECT|UPDATE|DELETE)\b)/i.test(
          peekLine,
        ) ||
          /\bVALUES[ \t]*\(/i.test(peekLine))
      ) {
        break;
      }
      const rec = readDelimitedRecord(text, pos, delim);
      if (rec.cells.length !== headerCells.length) break;
      // Guard against 2-column prose false positives (`This line,has comma` after a 2-col CSV)
      if (
        headerCells.length === 2 &&
        delim === ',' &&
        rec.cells.every((c) => c.text.includes(' ') && !text[c.start - 1]?.startsWith('"'))
      ) {
        break;
      }
      for (const [colIdx, info] of sensitiveCols) {
        const cell = rec.cells[colIdx]!;
        const trimmed = cell.text.trim();
        if (!trimmed) continue;
        const lead = cell.text.length - cell.text.trimStart().length;
        pushSecret(
          out,
          cell.start + lead,
          trimmed,
          info.labelPrefix,
          `${delim === '\t' ? 'TSV' : 'CSV'} column "${info.col}" detected`,
          info.customRule,
          info.category,
        );
      }
      pos = rec.nextPos;
    }
  }
}

const PGPASS_LINE_RE = /^([^:#\s\r\n]+):(\d{1,5}|\*):([^:\s\r\n]+):([^:\s\r\n]+):((?:\\:|[^\r\n])+)$/gm;

/** PostgreSQL `.pgpass` lines: `host:port:database:username:password` (supporting `\:`). */
export function scanPgpass(text: string, out: TextSpanMatch[]): void {
  if (!text.includes(':')) return;
  PGPASS_LINE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PGPASS_LINE_RE.exec(text)) !== null) {
    const host = m[1]!;
    const port = m[2]!;
    const pass = m[5]!;
    // Require plausible DB host (`localhost`, IP, dotted hostname, or `*`) and plausible port (`5432`, `*`, etc.)
    if (host !== '*' && host !== 'localhost' && !host.includes('.')) continue;
    if (port !== '*' && (Number(port) < 1 || Number(port) > 65535)) continue;
    if (pass.length < 3) continue;
    const passStart = m.index + m[0].length - pass.length;
    pushSecret(out, passStart, pass, 'PASSWORD', 'PostgreSQL .pgpass password detected');
  }
}

/** Python/Django `Local vars:` whitespace-aligned table (`  password        'Tricky#PyPass!9'`). */
export function scanTracebackLocals(
  text: string,
  customFieldMap: Map<string, CustomFieldRule>,
  out: TextSpanMatch[],
): void {
  if (!text.includes('Local vars')) return;
  const idx = text.indexOf('Local vars');
  let pos = text.indexOf('\n', idx);
  if (pos === -1) return;
  pos++;
  while (pos < text.length) {
    let nl = text.indexOf('\n', pos);
    if (nl === -1) nl = text.length;
    const rawLine = text.slice(pos, nl).replace(/\r$/, '');
    if (rawLine.trim().length === 0) break;
    const row = /^[ \t]+([A-Za-z_]\w{1,40})[ \t]{2,}(?:'([^'\r\n]+)'|"([^"\r\n]+)")[ \t]*$/.exec(rawLine);
    if (!row) {
      pos = nl + 1;
      continue;
    }
    const resolved = resolveColumnSecret(row[1]!, customFieldMap);
    if (resolved) {
      const val = row[2] ?? row[3]!;
      const valStart = pos + rawLine.lastIndexOf(val);
      pushSecret(
        out,
        valStart,
        val,
        resolved.labelPrefix,
        `Traceback local variable "${row[1]}" detected`,
        resolved.customRule,
      );
    }
    pos = nl + 1;
  }
}

const HL7_LINE_RE = /^(PID|NK1|PV1)\|([^\r\n]+)$/gm;

/** Healthcare HL7 v2 segments (`PID`, `NK1`, `PV1`): patient ID/MRN, name, DOB, address, phone, SSN, account, attending physician. */
export function scanHl7Segments(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('PID|') && !text.includes('NK1|') && !text.includes('PV1|')) return;
  HL7_LINE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HL7_LINE_RE.exec(text)) !== null) {
    const seg = m[1]!;
    const body = m[2]!;
    const bodyStart = m.index + seg.length + 1;
    const fields = body.split('|');
    let offset = bodyStart;
    const maskField = (idx1Based: number, label: string, reason: string, firstSubOnly = false): void => {
      const raw = fields[idx1Based - 1];
      if (!raw || raw.trim().length === 0) return;
      let start = offset;
      for (let i = 0; i < idx1Based - 1; i++) start += fields[i]!.length + 1;
      if (firstSubOnly) {
        // Handle HL7 `~` repetitions (`MRN111^^^H^MR~MRN222^^^H^MR`)
        const reps = raw.split('~');
        let repOff = start;
        for (const rep of reps) {
          const val = rep.split('^')[0]!;
          if (val.trim()) pushSecret(out, repOff, val, label, reason, undefined, 'identifier');
          repOff += rep.length + 1;
        }
        return;
      }
      pushSecret(out, start, raw, label, reason, undefined, 'identifier');
    };
    if (seg === 'PID') {
      maskField(3, 'MRN', 'HL7 PID-3 patient identifier detected', true);
      maskField(5, 'NAME', 'HL7 PID-5 patient name detected');
      maskField(7, 'DOB', 'HL7 PID-7 patient birth date detected');
      maskField(11, 'ADDRESS', 'HL7 PID-11 patient address detected');
      maskField(13, 'PHONE', 'HL7 PID-13 home phone detected');
      maskField(14, 'PHONE', 'HL7 PID-14 business phone detected');
      maskField(18, 'ACCOUNT', 'HL7 PID-18 account number detected', true);
      maskField(19, 'SSN', 'HL7 PID-19 SSN detected');
    } else if (seg === 'NK1') {
      maskField(2, 'NAME', 'HL7 NK1-2 next-of-kin name detected');
      maskField(4, 'ADDRESS', 'HL7 NK1-4 next-of-kin address detected');
      maskField(5, 'PHONE', 'HL7 NK1-5 next-of-kin phone detected');
    } else if (seg === 'PV1') {
      maskField(7, 'NAME', 'HL7 PV1-7 attending doctor detected');
    }
  }
}

const ISO20022_TAG_LABELS: Record<string, string> = {
  nm: 'NAME',
  strtnm: 'ADDRESS',
  bldgnb: 'ADDRESS',
  pstcd: 'POSTAL',
  twnnm: 'CITY',
  adrline: 'ADDRESS',
  bic: 'BANK_CODE',
  bicfi: 'BANK_CODE',
  iban: 'IBAN',
  mrn: 'MRN',
  dob: 'DOB',
  npi: 'NPI',
  dea: 'DEA',
  firstname: 'NAME',
  lastname: 'NAME',
  customername: 'NAME',
  street: 'ADDRESS',
};
const XML_PII_TAG_RE =
  /<([A-Za-z][\w:.-]{0,63})(?:[ \t][^<>\r\n]{0,120})?>([^<>\r\n]{1,256})<\/\1>/g;

/** ISO 20022 / SEPA XML and healthcare/PII XML elements (`<Nm>`, `<StrtNm>`, `<AdrLine>`, `<MRN>`, `<NPI>`, `<DEA>`, `<Street>`, `<CustomerName>`). */
export function scanXmlPiiTags(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('</')) return;
  XML_PII_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = XML_PII_TAG_RE.exec(text)) !== null) {
    const localTag = m[1]!.slice(m[1]!.lastIndexOf(':') + 1).toLowerCase();
    const label = ISO20022_TAG_LABELS[localTag];
    if (!label) continue;
    const raw = m[2]!;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const rawStart = m.index + m[0].length - m[1]!.length - 3 - raw.length;
    const valStart = rawStart + raw.indexOf(trimmed);
    pushSecret(out, valStart, trimmed, label, `XML PII element "${m[1]}" detected`, undefined, 'identifier');
  }
}

const SWIFT_PARTY_BLOCK_RE = /^:(50[AFK]?|59[AF]?):([^\r\n]+(?:\r?\n(?![:\-}]|[A-Za-z][A-Za-z0-9_-]{0,20}:)[^\r\n]+){0,4})/gm;

/** SWIFT MT103 ordering/beneficiary customer blocks (`:50K:/...`, `:59:/...`). */
export function scanSwiftMt103(text: string, out: TextSpanMatch[]): void {
  if (!text.includes(':50') && !text.includes(':59')) return;
  SWIFT_PARTY_BLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SWIFT_PARTY_BLOCK_RE.exec(text)) !== null) {
    const block = m[2]!;
    const blockStart = m.index + m[1]!.length + 2;
    const lines = block.split('\n');
    let off = blockStart;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.replace(/\r$/, '');
      const trimmed = line.trim();
      if (trimmed.length >= 2) {
        const isAcct = i === 0 && trimmed.startsWith('/');
        const val = isAcct ? trimmed.slice(1) : trimmed;
        const valStart = off + line.indexOf(val);
        pushSecret(
          out,
          valStart,
          val,
          isAcct ? 'ACCOUNT' : i <= 1 ? 'NAME' : 'ADDRESS',
          `SWIFT MT103 :${m[1]}: party field detected`,
          undefined,
          'identifier',
        );
      }
      off += lines[i]!.length + 1;
    }
  }
}

const EMAIL_HEADER_LINE_RE =
  /(?:^|\n|\\r\\n|\\n)[ \t]*(?:From|To|Cc|Bcc|Reply-To|Sender):[ \t]+((?:(?!\\r\\n|\\n)[^\r\n])+)/gi;
const EMAIL_HEADER_ENTRY_RE =
  /(?:"([^"\r\n]{2,80})"|(=\?[A-Za-z0-9_-]+\?[BbQq]\?[^?\r\n]+\?=)|([^<,"'\r\n]{2,80}?))[ \t]*<[^>\r\n]+@[^>\r\n]+>/g;
const GENERIC_SENDER_NAME_RE =
  /^(?:no-?reply|donotreply|support|admin|info|notifications?|alerts?|mailer-?daemon|postmaster|system|dependabot|github[ \t]+actions|gitlab[ \t]+ci|(?:support|sales|billing|security|ops|devops|engineering|platform|customer)[ \t]+team)$/i;

/** RFC 5322 email header display names (including RFC 2047 `=?UTF-8?B?...?=` and `\r\n`-escaped raw MIME) across all recipients. */
export function scanEmailDisplayNames(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('<') || !text.includes('@')) return;
  EMAIL_HEADER_LINE_RE.lastIndex = 0;
  let lm: RegExpExecArray | null;
  while ((lm = EMAIL_HEADER_LINE_RE.exec(text)) !== null) {
    const body = lm[1]!;
    if (!body.includes('<') || !body.includes('@')) continue;
    const bodyStart = lm.index + lm[0].length - body.length;
    EMAIL_HEADER_ENTRY_RE.lastIndex = 0;
    let em: RegExpExecArray | null;
    while ((em = EMAIL_HEADER_ENTRY_RE.exec(body)) !== null) {
      const quoted = em[1];
      const encodedWord = em[2];
      const unquoted = em[3]?.trim();
      const name = quoted ?? encodedWord ?? unquoted;
      if (!name || !/[A-Za-z\p{L}]/u.test(name)) continue;
      if (!encodedWord && GENERIC_SENDER_NAME_RE.test(name)) continue;
      const valStart = bodyStart + em.index + em[0].indexOf(name);
      pushSecret(out, valStart, name, 'NAME', 'Email header display name detected', undefined, 'identifier');
    }
  }
}
