/**
 * Strict, O(n) IPv4 and IPv6 validator and scanner.
 *
 * Designed to avoid false positives on version strings, OIDs, timestamps,
 * MAC addresses, and numbers embedded inside words, while scaling smoothly
 * to 10-50 MiB log inputs.
 */

export interface IpMatch {
  start: number;
  end: number;
  value: string;
  version: 4 | 6;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isWordChar(code: number): boolean {
  return isAsciiAlpha(code) || isDigit(code) || code === 0x5f; /* _ */
}

function isNonHexWordChar(code: number): boolean {
  return (
    (code >= 0x47 && code <= 0x5a) || // G-Z
    (code >= 0x67 && code <= 0x7a) || // g-z
    code === 0x5f // _
  );
}

function isIpv6RunChar(code: number): boolean {
  return isHexDigit(code) || code === 0x3a /* : */ || code === 0x2e; /* . */
}

function isZoneChar(code: number): boolean {
  return isWordChar(code) || code === 0x2e /* . */ || code === 0x2d; /* - */
}

function isValidIpv4Range(text: string, start: number, end: number): boolean {
  const len = end - start;
  if (len < 7 || len > 15) return false;

  let pos = start;
  for (let octet = 0; octet < 4; octet++) {
    if (pos >= end) return false;
    const first = text.charCodeAt(pos);
    if (!isDigit(first)) return false;

    let value = first - 0x30;
    let digits = 1;
    pos++;

    while (pos < end) {
      const code = text.charCodeAt(pos);
      if (!isDigit(code)) break;
      if (first === 0x30) {
        // No leading zeros (e.g. "01" is invalid)
        return false;
      }
      digits++;
      if (digits > 3) return false;
      value = value * 10 + (code - 0x30);
      pos++;
    }

    if (value > 255) return false;

    if (octet < 3) {
      if (pos >= end || text.charCodeAt(pos) !== 0x2e /* . */) {
        return false;
      }
      pos++;
    }
  }

  return pos === end;
}

/**
 * Strict IPv4 validation: 4 decimal octets 0..255 with no leading zeros.
 */
export function isValidIpv4(candidate: string): boolean {
  return isValidIpv4Range(candidate, 0, candidate.length);
}

function isValidHexGroupRange(text: string, start: number, end: number): boolean {
  const len = end - start;
  if (len < 1 || len > 4) return false;
  for (let i = start; i < end; i++) {
    if (!isHexDigit(text.charCodeAt(i))) return false;
  }
  return true;
}

function countIpv6SideGroups(
  text: string,
  start: number,
  end: number,
  allowTrailingIpv4: boolean,
): { ok: boolean; groups: number } {
  if (start === end) {
    return { ok: true, groups: 0 };
  }

  // Must not start or end with a single colon within a side
  if (text.charCodeAt(start) === 0x3a || text.charCodeAt(end - 1) === 0x3a) {
    return { ok: false, groups: 0 };
  }

  let groups = 0;
  let segStart = start;

  for (let i = start; i <= end; i++) {
    if (i === end || text.charCodeAt(i) === 0x3a /* : */) {
      if (i === segStart) {
        // Empty segment means another "::" or consecutive colons
        return { ok: false, groups: 0 };
      }
      const isLast = i === end;
      let hasDot = false;
      for (let j = segStart; j < i; j++) {
        if (text.charCodeAt(j) === 0x2e /* . */) {
          hasDot = true;
          break;
        }
      }
      if (hasDot) {
        if (!allowTrailingIpv4 || !isLast) {
          return { ok: false, groups: 0 };
        }
        if (!isValidIpv4Range(text, segStart, i)) {
          return { ok: false, groups: 0 };
        }
        groups += 2;
      } else {
        if (!isValidHexGroupRange(text, segStart, i)) {
          return { ok: false, groups: 0 };
        }
        groups += 1;
      }
      segStart = i + 1;
    }
  }

  return { ok: true, groups };
}

function isValidIpv6Range(text: string, start: number, end: number): boolean {
  let addrEnd = end;

  // Optional zone ID: %<zone> (bounded scan within [start, end))
  let percentIdx = -1;
  for (let i = start; i < end; i++) {
    if (text.charCodeAt(i) === 0x25 /* % */) {
      percentIdx = i;
      break;
    }
  }
  if (percentIdx !== -1) {
    addrEnd = percentIdx;
    const zoneStart = percentIdx + 1;
    if (zoneStart >= end) return false;
    for (let i = zoneStart; i < end; i++) {
      if (!isZoneChar(text.charCodeAt(i))) return false;
    }
  }

  const addrLen = addrEnd - start;
  // Minimum "::" (2), maximum "0000:0000:0000:0000:0000:0000:255.255.255.255" (45)
  if (addrLen < 2 || addrLen > 45) return false;

  // Find "::" if present
  let doubleColonIdx = -1;
  for (let i = start; i < addrEnd - 1; i++) {
    if (text.charCodeAt(i) === 0x3a && text.charCodeAt(i + 1) === 0x3a) {
      doubleColonIdx = i;
      break;
    }
  }

  if (doubleColonIdx !== -1) {
    // Ensure there is no second "::" or triple colon ":::"
    if (doubleColonIdx + 2 < addrEnd && text.charCodeAt(doubleColonIdx + 2) === 0x3a) {
      return false;
    }
    const left = countIpv6SideGroups(text, start, doubleColonIdx, false);
    if (!left.ok) return false;

    const right = countIpv6SideGroups(text, doubleColonIdx + 2, addrEnd, true);
    if (!right.ok) return false;

    // "::" must compress at least one 16-bit group
    return left.groups + right.groups < 8;
  }

  const full = countIpv6SideGroups(text, start, addrEnd, true);
  return full.ok && full.groups === 8;
}

/**
 * Strict IPv6 validation: full 8-group hex, compressed `::` (at most one),
 * IPv4-mapped (`::ffff:192.0.2.1`), and optional zone ID (`fe80::1%eth0`).
 */
export function isValidIpv6(candidate: string): boolean {
  return isValidIpv6Range(candidate, 0, candidate.length);
}

const VERSION_KEYWORDS = new Set([
  'v',
  'ver',
  'version',
  'release',
  'rel',
  'semver',
  'firmware',
  'fw',
  'build',
]);

function isVersionKeyword(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (VERSION_KEYWORDS.has(lower)) return true;
  if (
    lower.endsWith('_version') ||
    lower.endsWith('-version') ||
    lower.endsWith('version') ||
    lower.endsWith('_ver') ||
    lower.endsWith('-ver') ||
    lower.endsWith('_release') ||
    lower.endsWith('-release') ||
    lower.endsWith('release')
  ) {
    // Guard against words like "subversion" only if needed? No, still safe.
    return true;
  }
  return false;
}

const IP_PATH_SEGMENTS = new Set([
  'ip', 'ips', 'host', 'hosts', 'node', 'nodes', 'server', 'servers',
  'client', 'clients', 'addr', 'address', 'peer', 'peers', 'proxy',
  'from', 'to', 'src', 'dst', 'remote', 'origin', 'target', 'endpoint',
]);

const PRIVATE_IPV4_RE = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

/** Detect browser/product versions like `Chrome/126.0.0.0` or `Edg/126.0.0.0`. */
function isPrecededByProductSlash(text: string, start: number, end: number): boolean {
  if (start < 3 || text.charCodeAt(start - 1) !== 0x2f /* / */) return false;
  if (text.charCodeAt(start - 2) === 0x2f /* // */) return false;
  // Private RFC1918/CGNAT node IPs like `gke-prod-pool-1-a9c8b7d6/10.128.0.44` are IPs, not browser versions.
  const ip = text.slice(start, end);
  if (PRIVATE_IPV4_RE.test(ip) && !ip.endsWith('.0.0.0')) return false;
  let pos = start - 2;
  const minStart = Math.max(0, pos - 32);
  let hasAlpha = false;
  while (pos >= minStart) {
    const ch = text.charCodeAt(pos);
    if (isAsciiAlpha(ch)) {
      hasAlpha = true;
      pos--;
    } else if (isDigit(ch) || ch === 0x5f || ch === 0x2d || ch === 0x2e) {
      pos--;
    } else {
      break;
    }
  }
  if (!hasAlpha) return false;
  // A leading `/` means a URL path like `/nodes/10.0.0.1`, not a product/version token.
  if (pos >= 0 && (text.charCodeAt(pos) === 0x2f || text.charCodeAt(pos) === 0x3a)) return false;
  const word = text.slice(pos + 1, start - 1).toLowerCase();
  return word.length >= 2 && !IP_PATH_SEGMENTS.has(word);
}

/**
 * Detect prefixes like `version=1.2.3.4`, `version: 1.2.3.4`, or `"appVersion": "1.2.3.4"`.
 */
function isPrecededByVersionKeyword(text: string, start: number): boolean {
  let pos = start - 1;
  // Skip optional opening quote/whitespace
  while (pos >= 0) {
    const ch = text.charCodeAt(pos);
    if (ch === 0x20 || ch === 0x09 || ch === 0x22 || ch === 0x27) {
      pos--;
    } else {
      break;
    }
  }
  if (pos < 0) return false;

  const sep = text.charCodeAt(pos);
  if (sep !== 0x3d /* = */ && sep !== 0x3a /* : */) {
    return false;
  }
  pos--;

  // Skip whitespace/closing quote before '=' or ':'
  while (pos >= 0) {
    const ch = text.charCodeAt(pos);
    if (ch === 0x20 || ch === 0x09 || ch === 0x22 || ch === 0x27) {
      pos--;
    } else {
      break;
    }
  }
  if (pos < 0) return false;

  const keyEnd = pos + 1;
  const minStart = Math.max(0, keyEnd - 32);
  while (pos >= minStart) {
    const ch = text.charCodeAt(pos);
    if (isWordChar(ch) || ch === 0x2d /* - */) {
      pos--;
    } else {
      break;
    }
  }
  const keyStart = pos + 1;
  if (keyStart >= keyEnd) return false;

  return isVersionKeyword(text.slice(keyStart, keyEnd));
}

function hasAnyHexDigit(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    if (isHexDigit(text.charCodeAt(i))) return true;
  }
  return false;
}

function isSentenceDotAfter(text: string, dotIndex: number): boolean {
  const after = dotIndex + 1;
  if (after >= text.length) return true;
  const ch = text.charCodeAt(after);
  return (
    ch === 0x20 ||
    ch === 0x09 ||
    ch === 0x0a ||
    ch === 0x0d ||
    ch === 0x29 || // )
    ch === 0x5d || // ]
    ch === 0x7d || // }
    ch === 0x22 || // "
    ch === 0x27 || // '
    ch === 0x2c || // ,
    ch === 0x3b // ;
  );
}

function tryMatchIpv4InRun(
  text: string,
  runStart: number,
  runEnd: number,
  out: IpMatch[],
): void {
  // Within a [0-9a-fA-F:.] run, test each colon-delimited sub-segment for IPv4
  let segStart = runStart;
  while (segStart < runEnd) {
    let segEnd = segStart;
    while (segEnd < runEnd && text.charCodeAt(segEnd) !== 0x3a /* : */) {
      segEnd++;
    }

    // Trim trailing sentence dot if the run ends right after it (e.g. "192.0.2.1.")
    let candEnd = segEnd;
    if (
      candEnd === runEnd &&
      candEnd > segStart &&
      text.charCodeAt(candEnd - 1) === 0x2e &&
      isSentenceDotAfter(text, candEnd - 1)
    ) {
      candEnd--;
    }

    const candLen = candEnd - segStart;
    if (candLen >= 7 && candLen <= 15 && isValidIpv4Range(text, segStart, candEnd)) {
      const prevCode = segStart > 0 ? text.charCodeAt(segStart - 1) : -1;
      const nextCode = candEnd < text.length ? text.charCodeAt(candEnd) : -1;

      const badPrev =
        prevCode !== -1 &&
        (isWordChar(prevCode) || prevCode === 0x2e /* . */ || prevCode === 0x2d /* - */);
      const badNext =
        nextCode !== -1 &&
        (isWordChar(nextCode) ||
          (nextCode === 0x2e /* . */ && !isSentenceDotAfter(text, candEnd)));

      if (
        !badPrev &&
        !badNext &&
        !isPrecededByVersionKeyword(text, segStart) &&
        !isPrecededByProductSlash(text, segStart, candEnd)
      ) {
        out.push({
          start: segStart,
          end: candEnd,
          value: text.slice(segStart, candEnd),
          version: 4,
        });
      }
    }

    segStart = segEnd + 1;
  }
}

/**
 * Scan arbitrary text for strict IPv4 and IPv6 addresses in O(n) time.
 */
export function findIpAddresses(text: string): IpMatch[] {
  const len = text.length;
  const matches: IpMatch[] = [];
  let i = 0;

  while (i < len) {
    const startCode = text.charCodeAt(i);
    if (!isIpv6RunChar(startCode)) {
      i++;
      continue;
    }

    const runStart = i;
    let colonCount = 0;
    let dotCount = 0;

    while (i < len) {
      const code = text.charCodeAt(i);
      if (isHexDigit(code)) {
        i++;
      } else if (code === 0x3a /* : */) {
        colonCount++;
        i++;
      } else if (code === 0x2e /* . */) {
        dotCount++;
        i++;
      } else {
        break;
      }
    }

    const runEnd = i;

    if (colonCount >= 2) {
      // Potential IPv6 address (possibly with %zone suffix, or prefixed by e.g. "src:")
      let candStart = runStart;
      let candEnd = runEnd;

      // If prefixed by a non-hex word like "src:fe80::1", the run starts at "c:fe80::1"
      // with prev char 'r' (non-hex word char). Strip the leading "c:".
      if (candStart > 0 && isNonHexWordChar(text.charCodeAt(candStart - 1))) {
        let firstColon = candStart;
        while (firstColon < candEnd && text.charCodeAt(firstColon) !== 0x3a) {
          firstColon++;
        }
        // Only strip if it's a single colon (not "::")
        if (
          firstColon + 1 < candEnd &&
          text.charCodeAt(firstColon) === 0x3a &&
          text.charCodeAt(firstColon + 1) !== 0x3a
        ) {
          candStart = firstColon + 1;
        }
      }

      // Skip leading single ":" if not part of "::" (e.g. "host:fe80::1" where "host" ended in non-hex)
      while (
        candStart < candEnd &&
        text.charCodeAt(candStart) === 0x3a &&
        (candStart + 1 >= candEnd || text.charCodeAt(candStart + 1) !== 0x3a)
      ) {
        candStart++;
      }

      // Trim single trailing ":" (not "::") when followed by whitespace/EOF/closing delimiter
      // (e.g. "2001:db8::1: connection refused")
      if (
        candEnd - candStart >= 2 &&
        text.charCodeAt(candEnd - 1) === 0x3a &&
        text.charCodeAt(candEnd - 2) !== 0x3a
      ) {
        const afterColon = candEnd < len ? text.charCodeAt(candEnd) : -1;
        if (
          afterColon === -1 ||
          afterColon === 0x20 ||
          afterColon === 0x09 ||
          afterColon === 0x0a ||
          afterColon === 0x0d ||
          afterColon === 0x2c ||
          afterColon === 0x3b ||
          afterColon === 0x29 ||
          afterColon === 0x5d ||
          afterColon === 0x7d
        ) {
          candEnd--;
        }
      }

      // Trim trailing sentence dot when it's not part of an embedded IPv4
      if (
        candEnd > candStart &&
        text.charCodeAt(candEnd - 1) === 0x2e &&
        isSentenceDotAfter(text, candEnd - 1)
      ) {
        candEnd--;
      }

      // Optional zone ID: %<zone>
      let zoneEnd = candEnd;
      if (candEnd === runEnd && candEnd < len && text.charCodeAt(candEnd) === 0x25 /* % */) {
        let z = candEnd + 1;
        while (z < len && isZoneChar(text.charCodeAt(z))) {
          z++;
        }
        // Trim sentence-ending dot off zone ID (e.g. "fe80::1%eth0.")
        if (z > candEnd + 1 && text.charCodeAt(z - 1) === 0x2e && isSentenceDotAfter(text, z - 1)) {
          z--;
        }
        if (z > candEnd + 1) {
          zoneEnd = z;
        }
      }

      const prevCode = candStart > 0 ? text.charCodeAt(candStart - 1) : -1;
      const nextCode = zoneEnd < len ? text.charCodeAt(zoneEnd) : -1;

      const badPrev =
        prevCode !== -1 &&
        (isWordChar(prevCode) || prevCode === 0x2e /* . */);
      const afterHyphen =
        nextCode === 0x2d /* - */ &&
        zoneEnd + 1 < len &&
        ((text.charCodeAt(zoneEnd + 1) >= 0x41 && text.charCodeAt(zoneEnd + 1) <= 0x5a) ||
          (text.charCodeAt(zoneEnd + 1) >= 0x61 && text.charCodeAt(zoneEnd + 1) <= 0x7a));
      const badNext =
        nextCode !== -1 &&
        (isWordChar(nextCode) ||
          afterHyphen ||
          (nextCode === 0x2e /* . */ && !isSentenceDotAfter(text, zoneEnd)));

      // Require at least one hex digit so bare "::" in code/prose is not matched as an IP
      if (
        !badPrev &&
        !badNext &&
        zoneEnd - candStart <= 128 &&
        hasAnyHexDigit(text, candStart, candEnd)
      ) {
        let ipv6End = -1;
        if (isValidIpv6Range(text, candStart, zoneEnd)) {
          ipv6End = zoneEnd;
        } else if (zoneEnd === candEnd) {
          // HAProxy unbracketed IPv6:port (`2001:db8:1234:5678::9:51234`)
          const lastColon = text.lastIndexOf(':', candEnd - 1);
          if (lastColon > candStart + 1 && candEnd - lastColon - 1 >= 1 && candEnd - lastColon - 1 <= 5) {
            const portStr = text.slice(lastColon + 1, candEnd);
            if (/^\d{1,5}$/.test(portStr)) {
              const port = Number(portStr);
              if (port >= 1 && port <= 65535 && isValidIpv6Range(text, candStart, lastColon)) {
                ipv6End = lastColon;
              }
            }
          }
        }
        if (ipv6End !== -1) {
          matches.push({
            start: candStart,
            end: ipv6End,
            value: text.slice(candStart, ipv6End),
            version: 6,
          });
          if (zoneEnd > i) {
            i = zoneEnd;
          }
          continue;
        }
      }
    }

    if (dotCount >= 3) {
      tryMatchIpv4InRun(text, runStart, runEnd, matches);
    }
  }

  return matches;
}
