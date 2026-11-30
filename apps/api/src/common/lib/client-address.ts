// One key per client for the API's per-address limits (contracts/product-api.md, "Rate limits").
// An IPv6 client usually holds a whole /64, so counting each of its addresses alone would let it
// pass every limit by changing the last 64 bits: it counts as its /64. Framework-free.
import { isIPv4, isIPv6 } from 'node:net';

/** The 8 groups of an IPv6 address, each 4 hex digits. */
function groupsOf(ipv6: string): string[] {
  const [head = '', tail] = ipv6.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // A dotted IPv4 tail (`::ffff:192.0.2.1`, `64:ff9b::192.0.2.1`) is two groups.
  const expand = (parts: string[]) =>
    parts.flatMap((part) => {
      if (!part.includes('.')) return [part];
      const [a, b, c, d] = part.split('.').map(Number) as [number, number, number, number];
      return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
    });
  const l = expand(left);
  const r = expand(right);
  const middle = tail === undefined ? [] : Array<string>(Math.max(0, 8 - l.length - r.length)).fill('0');
  return [...l, ...middle, ...r].map((group) => group.padStart(4, '0').toLowerCase());
}

/**
 * The key a client's address counts under: an IPv4 address as it is (an IPv4-mapped IPv6 address
 * as its IPv4 one), an IPv6 address as its /64 (`2001:0db8:0001:0002::/64`), anything else, and
 * no address, as `unknown`.
 */
export function clientKey(ip: string | null | undefined): string {
  const address = (ip ?? '').trim().replace(/^\[|\]$/g, '').split('%')[0]!;
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return 'unknown';
  const groups = groupsOf(address);
  if (groups.slice(0, 5).every((group) => group === '0000') && groups[5] === 'ffff') {
    const [high, low] = [parseInt(groups[6]!, 16), parseInt(groups[7]!, 16)];
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}
