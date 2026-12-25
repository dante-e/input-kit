import { findIpAddresses } from '../ip-parser.ts';
import {
  FILE_EXTENSION_TLDS,
  HOST_CONTEXT_KEYS,
  INTERNAL_HOST_TLDS,
  MULTI_LABEL_CLOUD_SUFFIXES,
  PUBLIC_HOST_TLDS,
} from './rules.ts';
import {
  isAsciiAlpha,
  normalizeFieldKey,
  normalizeLookupKey,
  type TextSpanMatch,
} from './shared.ts';

const HOSTNAME_RE =
  /(?<![A-Za-z0-9._-])([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)(?![A-Za-z0-9._-])/g;

function isEmailLocalChar(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) || // A-Z
    (ch >= 97 && ch <= 122) || // a-z
    (ch >= 48 && ch <= 57) || // 0-9
    ch === 46 || // .
    ch === 95 || // _
    ch === 37 || // %
    ch === 43 || // +
    ch === 45 || // -
    (ch >= 0xc0 && ch <= 0x24f) // accented Latin letters: müller@
  );
}

function isEmailDomainChar(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) ||
    (ch >= 97 && ch <= 122) ||
    (ch >= 48 && ch <= 57) ||
    ch === 46 || // .
    ch === 45 // -
  );
}

const ENCODED_EMAIL_RE =
  /(?:(?<![A-Za-z0-9._%+-])|(?<=%(?:2F|20|3D|26|3F|252F|2520|253D|2526|253F)))([A-Za-z0-9._+-]{1,64})(?:%(?:25){0,2}40|&#64;|&#x40;|\\u0040|\\x40)([A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24})(?![A-Za-z0-9-])/gi;

/** An email in a URL, HTML entity, or escape sequence: ?email=maya%40example.com, maya&#64;example.com, maya\u0040example.com. */
export function scanEncodedEmails(text: string, out: TextSpanMatch[]): void {
  if (
    !text.includes('%40') &&
    !text.includes('%25') &&
    !text.includes('&#64;') &&
    !text.includes('&#x40;') &&
    !text.includes('&#X40;') &&
    !text.includes('\\u0040') &&
    !text.includes('\\x40')
  ) {
    return;
  }
  ENCODED_EMAIL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ENCODED_EMAIL_RE.exec(text)) !== null) {
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      category: 'email',
      severity: 'mask',
      reason: 'Encoded email address detected',
      matchValue: m[0],
      lookupKey: normalizeLookupKey('email', `${m[1]}@${m[2]}`),
      labelPrefix: 'EMAIL',
      userDefined: false,
    });
  }
}

export function scanEmails(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('@')) return;

  let pos = 0;
  while (pos < text.length) {
    const at = text.indexOf('@', pos);
    if (at === -1) break;

    // Expand local part backwards (RFC max 64 chars), stepping cleanly across `\uXXXX` / `\xXX` escapes
    let localStart = at;
    while (localStart > 0 && at - localStart < 96) {
      if (isEmailLocalChar(text.charCodeAt(localStart - 1))) {
        localStart -= 1;
        continue;
      }
      // Backslash right before `uXXXX` or `xXX` that was already consumed as ASCII local chars (`hans.j\u00f6rgensen@`)
      if (
        text.charCodeAt(localStart - 1) === 92 /* \ */ &&
        ((text.charCodeAt(localStart) === 117 /* u */ && /^[0-9a-fA-F]{4}/.test(text.slice(localStart + 1, localStart + 5))) ||
          (text.charCodeAt(localStart) === 120 /* x */ && /^[0-9a-fA-F]{2}/.test(text.slice(localStart + 1, localStart + 3))))
      ) {
        localStart -= 1;
        continue;
      }
      break;
    }
    while (localStart < at && text.charCodeAt(localStart) === 46) {
      localStart += 1;
    }

    // Expand domain part forwards (RFC max 253 chars)
    let domainEnd = at + 1;
    while (
      domainEnd < text.length &&
      domainEnd - (at + 1) < 253 &&
      isEmailDomainChar(text.charCodeAt(domainEnd))
    ) {
      domainEnd += 1;
    }
    while (domainEnd > at + 1 && text.charCodeAt(domainEnd - 1) === 46) {
      domainEnd -= 1;
    }

    pos = at + 1;

    if (localStart >= at || domainEnd <= at + 1) continue;
    // Reject if preceded by an extra '@' or local part ends in '.'
    if (localStart > 0 && text.charCodeAt(localStart - 1) === 64) continue;
    if (text.charCodeAt(at - 1) === 46) continue;
    if (domainEnd < text.length && text.charCodeAt(domainEnd) === 64) continue;

    // Reject URL embedded credentials (e.g. postgres://user:pass@host or https://user:pass#frag@host)
    if (localStart > 0 && (text.charCodeAt(localStart - 1) === 58 /* : */ || text.charCodeAt(localStart - 1) === 35 /* # */ || text.charCodeAt(localStart - 1) === 63 /* ? */)) {
      const lookback = text.slice(Math.max(0, localStart - 128), localStart);
      if (/[a-zA-Z][a-zA-Z0-9+.-]{1,15}:\/\/[^\s/@"'<>]+:[^\s/@"'<>]*$/.test(lookback)) {
        continue;
      }
    }

    let domain = text.slice(at + 1, domainEnd);
    const local = text.slice(localStart, at);
    if (local.includes('..') || domain.includes('..') || domain.startsWith('.') || domain.startsWith('-')) {
      continue;
    }

    // Strip trailing file extensions when email appears inside a filename like `maya@example.com.log`
    let labels = domain.split('.');
    while (labels.length >= 3) {
      const last = (labels[labels.length - 1] ?? '').toLowerCase();
      if (FILE_EXTENSION_TLDS.has(last)) {
        domainEnd -= last.length + 1;
        labels.pop();
        domain = labels.join('.');
      } else {
        break;
      }
    }

    // Also strip hyphenated filename suffixes after a known TLD (e.g. `maya@example.com-trace.log`)
    if (labels.length >= 2) {
      const lastLabel = labels[labels.length - 1] ?? '';
      const dashIdx = lastLabel.indexOf('-');
      if (dashIdx >= 2) {
        const candidateTld = lastLabel.slice(0, dashIdx).toLowerCase();
        if (PUBLIC_HOST_TLDS.has(candidateTld)) {
          domainEnd -= lastLabel.length - dashIdx;
          labels[labels.length - 1] = lastLabel.slice(0, dashIdx);
          domain = labels.join('.');
        }
      }
    }

    if (labels.length < 2) continue;
    const tld = labels[labels.length - 1] ?? '';
    if (tld.length < 2 || tld.length > 24) continue;
    let tldAlpha = true;
    for (let i = 0; i < tld.length; i++) {
      if (!isAsciiAlpha(tld.charCodeAt(i))) {
        tldAlpha = false;
        break;
      }
    }
    if (!tldAlpha) continue;

    // Ensure final character is valid domain char (not hyphen)
    if (domain.endsWith('-')) continue;

    const value = text.slice(localStart, domainEnd);
    out.push({
      start: localStart,
      end: domainEnd,
      category: 'email',
      severity: 'mask',
      reason: 'Email address detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('email', value),
      labelPrefix: 'EMAIL',
      userDefined: false,
    });
    pos = domainEnd;
  }
}

/** Addresses that mean "this machine". They are the same for everyone and help to explain an error. */
const LOCAL_IP_RE = /^(?:127(?:\.\d+){3}|0\.0\.0\.0|::1?)$/;

export function scanIps(text: string, out: TextSpanMatch[]): void {
  const ips = findIpAddresses(text);
  for (const ip of ips) {
    if (LOCAL_IP_RE.test(ip.value)) continue;
    out.push({
      start: ip.start,
      end: ip.end,
      category: 'ip_address',
      severity: 'suggest',
      reason: `IPv${ip.version} address detected`,
      matchValue: ip.value,
      lookupKey: normalizeLookupKey('ip_address', ip.value),
      labelPrefix: 'IP',
      userDefined: false,
    });
  }
}

function isInHostContext(text: string, start: number): boolean {
  // Preceded by URL scheme://
  if (start >= 3 && text.slice(start - 3, start) === '://') return true;
  // Preceded by userinfo@ in URL
  if (start > 0 && text[start - 1] === '@') {
    const windowStart = Math.max(0, start - 120);
    if (text.slice(windowStart, start).includes('://')) return true;
  }
  // Preceded by host= / hostname= / server= / etc.
  const lookbackStart = Math.max(0, start - 32);
  const before = text.slice(lookbackStart, start);
  const ctxMatch = /([A-Za-z][A-Za-z0-9_-]{1,20})[ \t]*[:=][ \t]*["']?$/.exec(before);
  if (ctxMatch && ctxMatch[1]) {
    if (HOST_CONTEXT_KEYS.has(normalizeFieldKey(ctxMatch[1]))) return true;
  }
  return false;
}

export function scanHostnames(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('.')) return;

  HOSTNAME_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HOSTNAME_RE.exec(text)) !== null) {
    let value = m[1];
    if (!value) continue;
    let start = m.index;
    const end = start + value.length;

    // Strip leading URL-encoded `/` hex prefix (`%2Fapp.example.com`, `%252F...`, `%25252F...`)
    if (start > 0 && text[start - 1] === '%') {
      const pctSlash = /^(?:25){0,3}2[Ff]/.exec(value);
      if (pctSlash) {
        start += pctSlash[0].length;
        value = value.slice(pctSlash[0].length);
        if (!value.includes('.')) continue;
      }
    }

    // Exclude email domains (preceded by '@' without URL context)
    const inUrl =
      start >= 3 &&
      (text.slice(start - 3, start) === '://' ||
        // The host after a password: mongodb://user:pass@db.example.com
        (text[start - 1] === '@' &&
          /:\/\/[^\s/"'<>]*@$/.test(text.slice(Math.max(0, start - 256), start))));
    if (!inUrl && start > 0 && text[start - 1] === '@') continue;

    const lower = value.toLowerCase();
    // Skip public JSON-Schema & Kubernetes API group domains (`$schema: https://json-schema.org/...`, `apiVersion: networking.k8s.io/v1`)
    if (lower === 'json-schema.org' || lower.endsWith('.json-schema.org')) continue;
    if (
      lower.endsWith('.k8s.io') &&
      /\bapiVersion[ \t]*:[ \t]*["']?$/i.test(text.slice(Math.max(0, start - 24), start))
    ) {
      continue;
    }
    const labels = lower.split('.');
    if (labels.length < 2) continue;

    const tld = labels[labels.length - 1] ?? '';
    if (tld.length < 2 || tld.length > 24 || FILE_EXTENSION_TLDS.has(tld)) continue;

    // Must have an alphabetic TLD
    let tldIsAlpha = true;
    for (let i = 0; i < tld.length; i++) {
      if (!isAsciiAlpha(tld.charCodeAt(i))) {
        tldIsAlpha = false;
        break;
      }
    }
    if (!tldIsAlpha) continue;

    const hasCloudSuffix = MULTI_LABEL_CLOUD_SUFFIXES.some(
      (suffix) => lower === suffix || lower.endsWith(`.${suffix}`),
    );
    const isInternal = INTERNAL_HOST_TLDS.has(tld);
    const isPublic = PUBLIC_HOST_TLDS.has(tld);
    const inHostCtx = isInHostContext(text, start);

    const matched =
      hasCloudSuffix ||
      isInternal ||
      inHostCtx ||
      inUrl ||
      (isPublic &&
        labels.length >= 3 &&
        // Skip reverse-DNS bundle/package IDs (`com.acme.mobile.app`, `org.example.app`) outside URL/host contexts.
        !/^(?:com|org|net|io|gov|edu)\./.test(lower));

    if (!matched) continue;

    out.push({
      start,
      end,
      category: 'hostname',
      severity: 'suggest',
      reason: 'Hostname or internal domain detected',
      matchValue: value,
      lookupKey: normalizeLookupKey('hostname', value),
      labelPrefix: 'HOST',
      userDefined: false,
    });
  }
}
