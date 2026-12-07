/**
 * Whether a database's host, as typed, is on a private network (W37 on hosted Otterflo). Hosted
 * Otterflo's runners refuse those (`ALLOW_PRIVATE_SOURCES=false`, contracts/data-sources.md), so
 * the connect page points to a runner on that network before anything is saved. Only a hint: a
 * public name can still resolve to a private address, which the runner refuses as it connects
 * (`isPrivateNetworkRefusal`). The address blocks are the runner's (apps/runner/src/endpoints.rs).
 * Plain TypeScript, tested on its own (__tests__/private-host.test.ts).
 */

/** IPv4 blocks: "this network", private, shared (carrier-grade NAT), loopback, link-local, IETF, benchmarking, multicast, reserved. */
const BLOCKED_V4: ReadonlyArray<readonly [address: string, prefix: number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

/** IPv6 blocks: unspecified, loopback, discard, unique local, link-local, old site-local, multicast. */
const BLOCKED_V6: ReadonlyArray<readonly [address: string, prefix: number]> = [
  ["::", 128],
  ["::1", 128],
  ["100::", 64],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
];

/** Names only a private network answers: this machine, mDNS, and the endings companies keep for their own networks. */
const PRIVATE_ENDINGS = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".intranet", ".corp", ".private", ".home"];

/** The host as the address bar would write it: `2130706433` and `0x7f.1` are `127.0.0.1`, `[::FFFF:10.0.0.1]` is `[::ffff:a00:1]`. */
function canonical(host: string): string | null {
  try {
    return new URL(`http://${host}/`).hostname;
  } catch {
    return null;
  }
}

function v4Value(text: string): number | null {
  const parts = text.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((value, part) => value * 256 + Number(part), 0);
}

function v4Blocked(value: number): boolean {
  return BLOCKED_V4.some(([address, prefix]) => {
    const size = 2 ** (32 - prefix);
    return Math.floor(value / size) === Math.floor(v4Value(address)! / size);
  });
}

/** An IPv6 address in its eight groups, from the compressed hex form `URL` writes. */
function v6Groups(text: string): number[] | null {
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 2 && fill < 1)) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...tail];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
}

function v6Blocked(groups: readonly number[]): boolean {
  return BLOCKED_V6.some(([address, prefix]) => {
    const network = v6Groups(address)!;
    let left = prefix;
    for (let index = 0; index < 8 && left > 0; index += 1) {
      const bits = Math.min(16, left);
      const shift = 16 - bits;
      if (groups[index]! >> shift !== network[index]! >> shift) return false;
      left -= bits;
    }
    return true;
  });
}

/** The IPv4 address an IPv6 one carries: mapped or compatible, NAT64, or 6to4. */
function embeddedV4(groups: readonly number[]): number | null {
  const v4 = (high: number, low: number) => high * 65536 + low;
  if (groups.slice(0, 5).every((group) => group === 0) && (groups[5] === 0xffff || groups[5] === 0)) return v4(groups[6]!, groups[7]!);
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) return v4(groups[6]!, groups[7]!);
  if (groups[0] === 0x2002) return v4(groups[1]!, groups[2]!);
  return null;
}

/**
 * Whether the host is on a private network: an address in a private block (IPv4 or IPv6, in any
 * form the address bar reads), `localhost`, a name with no dot (`db`), or a name with a private
 * ending (`db.internal`, `nas.local`). False for public names and for what can't be read.
 */
export function isPrivateHost(host: string): boolean {
  const typed = host.trim().toLowerCase().replace(/\.$/, "");
  if (!typed) return false;
  // A zone (`fe80::1%en0`) only goes with link-local addresses.
  if (typed.includes("%")) return true;
  const bare = typed.replace(/^\[/, "").replace(/\]$/, "");
  if (bare.includes(":")) {
    const written = canonical(`[${bare}]`);
    const groups = written ? v6Groups(written.slice(1, -1)) : null;
    if (!groups) return false;
    const v4 = embeddedV4(groups);
    return v4 === null ? v6Blocked(groups) : v4Blocked(v4);
  }
  const name = canonical(bare);
  if (!name) return false;
  const v4 = v4Value(name);
  if (v4 !== null) return v4Blocked(v4);
  if (name === "localhost" || !name.includes(".")) return true;
  return PRIVATE_ENDINGS.some((ending) => name.endsWith(ending));
}

/** The runner's refusal of a private host (apps/runner/src/sources/postgres.rs), on servers that don't allow them. */
const REFUSAL = /\bis on a private network\. This server doesn't allow sources on private networks\b/;

/** Whether a check failed because the server's runners don't reach private networks. */
export function isPrivateNetworkRefusal(message: string | null | undefined): boolean {
  return REFUSAL.test(message?.trim() ?? "");
}
