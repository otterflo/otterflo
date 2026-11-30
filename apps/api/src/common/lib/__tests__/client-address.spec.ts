import { describe, expect, it } from 'vitest';
import { clientKey } from '../client-address.js';

describe("a client's key for the per-address limits", () => {
  it('is an IPv4 address as it is, and an IPv4-mapped one as its IPv4 address', () => {
    expect(clientKey('192.0.2.10')).toBe('192.0.2.10');
    expect(clientKey('::ffff:192.0.2.10')).toBe('192.0.2.10');
    expect(clientKey('::ffff:c000:20a')).toBe('192.0.2.10');
  });

  it('is an IPv6 address as its /64, however it is written', () => {
    const key = '2001:0db8:0001:0002::/64';
    for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:DB8:1:2:0:0:0:9', '[2001:db8:1:2::7]', 'fe80::1%eth0'.replace('fe80::1', '2001:db8:1:2::1')]) {
      expect(clientKey(ip), ip).toBe(key);
    }
    expect(clientKey('2001:db8:1:3::1')).toBe('2001:0db8:0001:0003::/64');
    expect(clientKey('::1')).toBe('0000:0000:0000:0000::/64');
  });

  it('is unknown without an address', () => {
    expect(clientKey(undefined)).toBe('unknown');
    expect(clientKey('')).toBe('unknown');
    expect(clientKey('not an address')).toBe('unknown');
  });
});
