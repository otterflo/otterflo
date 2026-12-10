// Model endpoints on private networks, for ALLOW_PRIVATE_MODEL_ENDPOINTS=false. Framework-free.
// The runner checks again when it calls a model: keep this file in step with
// apps/runner/src/endpoints.rs.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
// IPv4: "this network", private, shared (carrier-grade NAT, where Alibaba's metadata lives),
// loopback, link-local (where cloud metadata lives), IETF protocol assignments, the documentation
// networks, the old 6to4 relays, benchmarking, multicast and reserved: the ranges Otterflo Cloud's
// web service refuses too, so a web fetch is judged alike on both sides (contracts/web-tools.md).
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
// IPv6: unspecified, loopback, IPv4-compatible and IPv4-translated forms, local NAT64, discard,
// Teredo and the other IETF assignments, documentation (both), 6to4, segment routing, unique local
// (AWS's metadata at fd00:ec2::254 is in it), link-local, old site-local and multicast.
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::', 96],
  ['::ffff:0:0:0', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
  ['5f00::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}
/** The only IPv6 space allocated for the internet: anything outside it is reserved. */
const globalUnicast = new BlockList();
globalUnicast.addSubnet('2000::', 3, 'ipv6');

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

/** The IPv4 address an IPv4-mapped (::ffff:0:0/96) or NAT64 (64:ff9b::/96) address stands for: those are judged by it. */
function embeddedIpv4(groups: number[]): string | null {
  const zero = (from: number, to: number) => groups.slice(from, to).every((group) => group === 0);
  if (zero(0, 5) && groups[5] === 0xffff) return ipv4Of(groups[6]!, groups[7]!);
  if (groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6)) return ipv4Of(groups[6]!, groups[7]!);
  return null;
}

/** Whether an address is off the public internet: private, loopback, link-local, reserved and the like. */
export function isPrivateAddress(address: string): boolean {
  // A zone (fe80::1%en0) only goes with link-local addresses.
  if (address.includes('%')) return true;
  if (isIP(address) === 4) return blocked.check(address, 'ipv4');
  const groups = isIP(address) === 6 ? ipv6Groups(address) : null;
  if (!groups) return true;
  const ipv4 = embeddedIpv4(groups);
  if (ipv4) return blocked.check(ipv4, 'ipv4');
  const canonical = groups.map((group) => group.toString(16)).join(':');
  return blocked.check(canonical, 'ipv6') || !globalUnicast.check(canonical, 'ipv6');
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
