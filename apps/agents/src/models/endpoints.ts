// Model endpoints on private networks, for ALLOW_PRIVATE_MODEL_ENDPOINTS=false.
// The product API checks when a provider is saved; the worker checks before each call. Keep this
// file in step with apps/api/src/model-providers/lib/private-endpoints.ts.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
// IPv4: "this network", private, shared (carrier-grade NAT), loopback, link-local (where cloud
// metadata lives), IETF protocol assignments, benchmarking, multicast and reserved.
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
// IPv6: unspecified, loopback, discard, unique local, link-local, old site-local and multicast.
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['100::', 64],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** An IPv6 address as its eight 16-bit groups, or null when it isn't one. */
function ipv6Groups(address: string): number[] | null {
  let canonical: string;
  try {
    // The URL parser writes IPv6 in one form: lower case, compressed, no dotted IPv4 part.
    canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const [head, tail] = canonical.includes('::') ? canonical.split('::') : [canonical, null];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right].map((group) => parseInt(group, 16));
  return groups.length === 8 && groups.every((group) => Number.isInteger(group) && group >= 0 && group <= 0xffff) ? groups : null;
}

const ipv4Of = (high: number, low: number) => [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');

/** The IPv4 address an IPv6 address carries: mapped, compatible, NAT64 or 6to4. */
function embeddedIpv4(groups: number[]): string | null {
  const zero = (from: number, to: number) => groups.slice(from, to).every((group) => group === 0);
  if (zero(0, 5) && (groups[5] === 0xffff || groups[5] === 0)) return ipv4Of(groups[6]!, groups[7]!);
  if (groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6)) return ipv4Of(groups[6]!, groups[7]!);
  if (groups[0] === 0x2002) return ipv4Of(groups[1]!, groups[2]!);
  return null;
}

/** Whether an address is off the public internet: private, loopback, link-local and the like. */
export function isPrivateAddress(address: string): boolean {
  // A zone (fe80::1%en0) only goes with link-local addresses.
  if (address.includes('%')) return true;
  if (isIP(address) === 4) return blocked.check(address, 'ipv4');
  const groups = isIP(address) === 6 ? ipv6Groups(address) : null;
  if (!groups) return true;
  const ipv4 = embeddedIpv4(groups);
  return ipv4 ? blocked.check(ipv4, 'ipv4') : blocked.check(address, 'ipv6');
}

export type Resolve = (host: string) => Promise<string[]>;

const resolveAll: Resolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map((found) => found.address);

/**
 * Why a model endpoint can't be used when private endpoints are off, or null when it can. A
 * host counts as private when any of its addresses is.
 */
export async function privateEndpointProblem(baseUrl: string, resolve: Resolve = resolveAll): Promise<string | null> {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return `${baseUrl} is not a valid address.`;
  }
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch {
    return `The address of ${host} could not be found.`;
  }
  if (!addresses.length) return `The address of ${host} could not be found.`;
  const found = addresses.find(isPrivateAddress);
  if (!found) return null;
  const shown = found === host ? host : `${host} (${found})`;
  return `${shown} is on a private network. This server doesn't allow model endpoints on private networks.`;
}
