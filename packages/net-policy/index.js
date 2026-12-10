// Addresses and host names off the public internet (blocked.json), for the TypeScript sides: the
// product API's checks (model endpoints, web_fetch, mail hosts, the company lookup) and the web
// app's hint for a database's host. The runner reads the same file as it builds
// (apps/runner/src/endpoints.rs), and every side's tests read the same cases (cases.json).
//
// Plain JavaScript with types beside it (index.d.ts), for Node and the browser alike, so neither
// needs a build step. No dependencies.
import policy from './blocked.json' with { type: 'json' };

/** A dotted IPv4 address, four numbers from 0 to 255 without leading zeros, as a number; null otherwise. */
function ipv4Value(text) {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

/**
 * An IPv6 address as its eight 16-bit groups, or null when it isn't one: compressed (`::`) or not,
 * in any case, its last 32 bits maybe written as a dotted IPv4 address. No zone, no brackets.
 */
function ipv6Groups(text) {
  if (!text.includes(':') || !/^[0-9a-f:.]+$/i.test(text)) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const last = halves.length === 2 ? tail : head;
  if (last.length && last[last.length - 1].includes('.')) {
    const ipv4 = ipv4Value(last.pop());
    if (ipv4 === null) return null;
    last.push(Math.floor(ipv4 / 0x10000).toString(16), (ipv4 % 0x10000).toString(16));
  }
  if (![...head, ...tail].every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  return [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail].map((group) => parseInt(group, 16));
}

/** `10.0.0.0/8` or `fc00::/7` as its address and prefix length, checked: no bits set past the prefix. */
function network(cidr, version) {
  const [address, length, ...rest] = cidr.split('/');
  const value = version === 4 ? ipv4Value(address) : ipv6Groups(address);
  const prefix = Number(length);
  if (value === null || rest.length || !/^\d{1,3}$/.test(length ?? '') || prefix > (version === 4 ? 32 : 128)) {
    throw new Error(`blocked.json: ${cidr} is not an IPv${version} network`);
  }
  const clear = version === 4 ? value % 2 ** (32 - prefix) === 0 : value.every((group, index) => group % 2 ** (16 - Math.min(16, Math.max(0, prefix - index * 16))) === 0);
  if (!clear) throw new Error(`blocked.json: ${cidr} has bits set past its prefix`);
  return { value, prefix };
}

function inIpv4(value, network) {
  const size = 2 ** (32 - network.prefix);
  return Math.floor(value / size) === Math.floor(network.value / size);
}

/** Whether an IPv6 address (its groups) is in a network: the same first `prefix` bits. */
function inIpv6(groups, network) {
  let left = network.prefix;
  for (let index = 0; index < 8 && left > 0; index += 1) {
    const bits = Math.min(16, left);
    if (groups[index] >> (16 - bits) !== network.value[index] >> (16 - bits)) return false;
    left -= bits;
  }
  return true;
}

const IPV4 = policy.ipv4.map((entry) => network(entry.network, 4));
const IPV6 = policy.ipv6.map((entry) => network(entry.network, 6));
const IPV4_IN_IPV6 = policy.ipv4InIpv6.map((entry) => {
  const carrier = network(entry.network, 6);
  if (carrier.prefix !== 96) throw new Error(`blocked.json: ${entry.network} must be a /96 to carry an IPv4 address`);
  return carrier;
});
const IPV6_INTERNET = network(policy.ipv6Internet.network, 6);

/** The endings only a private network's names have (blocked.json, `internalNames.endings`): `local`, `home.arpa`… */
export const INTERNAL_NAME_ENDINGS = Object.freeze([...policy.internalNames.endings]);

/** 4 or 6 when the text is an IP address as an address is written (no zone, no brackets), 0 otherwise. */
export function ipVersion(text) {
  if (typeof text !== 'string') return 0;
  if (ipv4Value(text) !== null) return 4;
  return ipv6Groups(text) ? 6 : 0;
}

const ipv4Private = (value) => IPV4.some((entry) => inIpv4(value, entry));

/**
 * Whether an address is off the public internet: private, loopback, link-local, documentation,
 * reserved and the like (blocked.json's rules). An address with a zone counts as private, and so
 * does text that isn't an address.
 */
export function isPrivateAddress(address) {
  if (typeof address !== 'string' || address.includes('%')) return true;
  const ipv4 = ipv4Value(address);
  if (ipv4 !== null) return ipv4Private(ipv4);
  const groups = ipv6Groups(address);
  if (!groups) return true;
  if (IPV4_IN_IPV6.some((carrier) => inIpv6(groups, carrier))) return ipv4Private(groups[6] * 0x10000 + groups[7]);
  return IPV6.some((entry) => inIpv6(groups, entry)) || !inIpv6(groups, IPV6_INTERNET);
}

/** A host name in lower case, without its final dots (`LOCALHOST.` is `localhost`). A loop, not a regular expression: one would take quadratic time on a name of many dots. */
function bareName(host) {
  const name = String(host).toLowerCase();
  let end = name.length;
  while (end > 0 && name[end - 1] === '.') end -= 1;
  return name.slice(0, end);
}

/** Whether a host name is, or ends in, one of the endings only a private network's names have. */
export function hasInternalEnding(name) {
  const lower = bareName(name);
  return INTERNAL_NAME_ENDINGS.some((ending) => lower === ending || lower.endsWith(`.${ending}`));
}

/**
 * Whether a host name only means something inside a network: a name of one label (`db`), or one
 * with an internal ending (`localhost`, `printer.local`). In any case, with or without a final
 * dot. An IP address is no name: false.
 */
export function isInternalName(host) {
  const name = bareName(host);
  if (!name || ipVersion(name) !== 0) return false;
  return !name.includes('.') || hasInternalEnding(name);
}
