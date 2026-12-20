import { describe, expect, it } from 'vitest';
import {
  findIpAddresses,
  isValidIpv4,
  isValidIpv6,
} from '../../src/core/ip-parser.ts';

describe('ip-parser: isValidIpv4', () => {
  it('accepts valid IPv4 addresses', () => {
    expect(isValidIpv4('0.0.0.0')).toBe(true);
    expect(isValidIpv4('127.0.0.1')).toBe(true);
    expect(isValidIpv4('10.24.0.15')).toBe(true);
    expect(isValidIpv4('192.168.1.254')).toBe(true);
    expect(isValidIpv4('255.255.255.255')).toBe(true);
  });

  it('rejects invalid IPv4 addresses', () => {
    expect(isValidIpv4('256.0.0.1')).toBe(false);
    expect(isValidIpv4('192.168.1.999')).toBe(false);
    expect(isValidIpv4('01.2.3.4')).toBe(false); // leading zero
    expect(isValidIpv4('192.168.01.1')).toBe(false);
    expect(isValidIpv4('1.2.3')).toBe(false);
    expect(isValidIpv4('1.2.3.4.5')).toBe(false);
    expect(isValidIpv4('1.2.3.')).toBe(false);
    expect(isValidIpv4('.1.2.3.4')).toBe(false);
  });
});

describe('ip-parser: isValidIpv6', () => {
  it('accepts full, compressed, IPv4-mapped, and zone-ID IPv6 addresses', () => {
    expect(isValidIpv6('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe(true);
    expect(isValidIpv6('2001:db8:85a3::8a2e:370:7334')).toBe(true);
    expect(isValidIpv6('::1')).toBe(true);
    expect(isValidIpv6('::')).toBe(true);
    expect(isValidIpv6('fe80::1')).toBe(true);
    expect(isValidIpv6('fe80::1%eth0')).toBe(true);
    expect(isValidIpv6('::ffff:192.0.2.128')).toBe(true);
    expect(isValidIpv6('64:ff9b::192.0.2.33')).toBe(true);
  });

  it('rejects invalid IPv6 addresses', () => {
    expect(isValidIpv6('2001:db8::8a2e::7334')).toBe(false); // double ::
    expect(isValidIpv6('2001:db8:85a3:0:0:8a2e:370:7334:1')).toBe(false); // 9 groups
    expect(isValidIpv6('2001:db8:85a3:0:0:8a2e:370')).toBe(false); // 7 groups without ::
    expect(isValidIpv6('gggg::1')).toBe(false);
    expect(isValidIpv6('12345::1')).toBe(false);
    expect(isValidIpv6('::ffff:999.0.0.1')).toBe(false);
  });
});

describe('ip-parser: findIpAddresses', () => {
  it('finds IPv4 and IPv6 addresses with exact offsets including bracketed forms', () => {
    const text =
      'src=10.24.0.15 dst=[2001:db8::1]:443 gw=fe80::1%eth0 mapped=::ffff:192.0.2.128 full=2001:0db8:85a3:0000:0000:8a2e:0370:7334 loopback=::1';
    const matches = findIpAddresses(text);

    expect(matches.map((m) => [m.value, m.version])).toEqual([
      ['10.24.0.15', 4],
      ['2001:db8::1', 6],
      ['fe80::1%eth0', 6],
      ['::ffff:192.0.2.128', 6],
      ['2001:0db8:85a3:0000:0000:8a2e:0370:7334', 6],
      ['::1', 6],
    ]);

    for (const m of matches) {
      expect(text.slice(m.start, m.end)).toBe(m.value);
    }
  });

  it('rejects version numbers, OIDs, timestamps, MAC addresses, and bare ::', () => {
    const negatives = [
      'v1.2.3.4',
      'v20.16.0',
      '1.2.3',
      'version=1.2.3.4',
      'ver: 1.2.3.4',
      'oid=1.2.3.4.5',
      '1.3.6.1.4.1.9',
      '12:34:56',
      '2026-12-19T21:55:00Z',
      'aa:bb:cc:dd:ee:ff',
      'std::vector<int>',
      'foo::bar',
    ];

    for (const sample of negatives) {
      expect(findIpAddresses(sample), `should not match IP in: ${sample}`).toEqual([]);
    }
  });
});
