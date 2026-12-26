/**
 * Machine names without a domain. A server name such as `k8s-ingress` says where a log line
 * came from and stays readable. A device name such as `laptop-ppatel-09` can name its user.
 */

import { isEverydayWord } from './ml/features.ts';
import type { TextSpanMatch } from './shared.ts';

const SERVER_WORDS = new Set(
  `api app apps auth backend backup balancer bastion batch billing broker build builder cache cd cdn checkout ci cluster
  consumer container control controller coredns cron daemon database db dev dns docker edge elastic etcd events frontend
  fw gateway gke grafana grpc gw haproxy host http https ingress internal istio jenkins job jump k8s k3s kafka kube
  kubernetes lb ldap linux load log logs mail master metrics mongo monitor mq mta mx mysql nat nfs nginx node ns origin
  payment payments pg plane pod pool postgres primary private prod production prometheus proxy public qa queue rabbitmq
  redis registry relay replica router runner scheduler search secondary server service smtp split sql srv ssh stage
  staging storage stream switch syslog task test traefik uat vault vm vpn web webhook worker www zookeeper
  us eu ap ca sa af me east west north south central az`.split(/\s+/),
);
const DEVICE_RE = /^(?:laptop|desktop|macbook|mbp|mba|imac|iphone|ipad|android|pixel|galaxy|thinkpad|surface|notebook|workstation|pc|phone|tablet|chromebook)$/i;
const DEVICE_WORD_RE = new RegExp(DEVICE_RE.source.slice(1, -1), 'i');
/** Words of a device name that do not name anyone */
const DEVICE_DETAIL_RE = /^(?:pro|air|max|mini|plus|ultra|local|lan|home|office|corp|win\d*|mac|the|of|new|old|spare|loaner|guest|shared|lobby|kiosk|reception|s|[a-z]?\d+[a-z]?)$/i;

const partsOf = (name: string): string[] => name.split(/[-_.’']+/).filter(Boolean);
/** The random ends of a pod name: `-7d9f8c6b5-x92kp` */
const POD_SUFFIX_RE = /(?:-[a-f0-9]{8,10})?-[a-z0-9]{5}$/;

/** A name made only of server words and numbers. An unknown word could be a person or a customer. */
export function isServerName(name: string): boolean {
  if (/[.\s]/.test(name)) return false;
  const base = name.toLowerCase().replace(POD_SUFFIX_RE, (end) => (/\d/.test(end) ? '' : end));
  const words = partsOf(base).map((part) => part.replace(/\d+[a-z]?$/, ''));
  if (words.some((word) => DEVICE_RE.test(word))) return false;
  return words.some((w) => SERVER_WORDS.has(w)) && words.every((w) => w.length < 2 || SERVER_WORDS.has(w) || isEverydayWord(w));
}

const DEVICE_NAME_RE =
  /(?<![\p{L}\p{N}_./@%-])(?=[\p{L}\p{N}_’'-]{0,40}(?:laptop|desktop|macbook|mbp|mba|imac|iphone|ipad|android|pixel|galaxy|thinkpad|surface|notebook|workstation|pc|phone|tablet|chromebook)(?![\p{L}]))[\p{L}\p{N}]+(?:[-_’'][\p{L}\p{N}]+){1,6}(?:\.(?:local|lan|home|internal|corp))?(?![\p{L}\p{N}_/=(-])/giu;
/** `Noras-Air`: a short Mac name that does not say what the device is */
const OWNED_MAC_RE = /(?<![\w.-])(\p{Lu}\p{Ll}{2,})s-(?:Air|Mini|Mac|MBP|Studio)(?:-\d+)?(?:\.(?:local|lan|home))?(?![\w.-])/gu;
/** Where a machine name is expected: a syslog header, a host field, or a name with a local domain */
const HOST_FIELD_BEFORE_RE = /(?:\b(?:host|hostname|host_name|device|device_name|computer|computer_name|machine|workstation|client_name|endpoint)\\*["']?[ \t]*[:=][ \t]*\\*["']?|(?:^|\n)(?:<\d{1,3}>)?[A-Z][a-z]{2}[ ]{1,2}\d{1,2} \d\d:\d\d:\d\d |(?:^|\n)(?:<\d{1,3}>\d? ?)?\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d) )$/i;

/** Devices named after their user: `laptop-ppatel-09.local`, `hostname=Priyas-MacBook-Pro` */
export function scanDeviceNames(text: string, out: TextSpanMatch[]): void {
  for (const m of text.matchAll(OWNED_MAC_RE)) {
    if (!HOST_FIELD_BEFORE_RE.test(text.slice(Math.max(0, m.index - 64), m.index)) || isEverydayWord(m[1]!) || isEverydayWord(`${m[1]}s`)) continue;
    out.push({
      start: m.index, end: m.index + m[0].length, category: 'hostname', severity: 'mask',
      reason: 'Device named after a person detected', matchValue: m[0], lookupKey: m[0].toLowerCase(),
      labelPrefix: 'HOST', userDefined: false,
    });
  }
  if (!DEVICE_WORD_RE.test(text)) return;
  for (const m of text.matchAll(DEVICE_NAME_RE)) {
    const value = m[0];
    const before = text.slice(Math.max(0, m.index - 64), m.index);
    if (!/\.(?:local|lan|home)$/i.test(value) && !HOST_FIELD_BEFORE_RE.test(before)) continue;
    const parts = partsOf(value);
    if (!parts.some((part) => DEVICE_RE.test(part))) continue;
    const named = parts.some((part) => !DEVICE_RE.test(part) && !DEVICE_DETAIL_RE.test(part) &&
      !SERVER_WORDS.has(part.toLowerCase()) && !isEverydayWord(part));
    if (!named) continue;
    out.push({
      start: m.index, end: m.index + value.length, category: 'hostname', severity: 'mask',
      reason: 'Device named after a person detected', matchValue: value, lookupKey: value.toLowerCase(),
      labelPrefix: 'HOST', userDefined: false,
    });
  }
}
