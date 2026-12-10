/**
 * Whether a database's host, as typed, is on a private network (W37 on hosted Otterflo). Hosted
 * Otterflo's runners refuse those (`ALLOW_PRIVATE_SOURCES=false`, contracts/data-sources.md), so
 * the connect page points to a runner on that network before anything is saved. Only a hint: a
 * public name can still resolve to a private address, which the runner refuses as it connects
 * (`isPrivateNetworkRefusal`). The addresses and the internal names are the ones the runner and
 * the API refuse (@otterflo/net-policy, packages/net-policy/blocked.json). Plain TypeScript, tested
 * on its own (__tests__/private-host.test.ts).
 */
import { ipVersion, isInternalName, isPrivateAddress } from "@otterflo/net-policy";

/** Endings the hint adds to the shared ones: what people name a home or company network's hosts, which no public name uses. */
const HINT_ENDINGS = ["private", "home"];

/** The host as the address bar would write it: `2130706433` and `0x7f.1` are `127.0.0.1`, `[::FFFF:10.0.0.1]` is `[::ffff:a00:1]`. */
function canonical(host: string): string | null {
  try {
    return new URL(`http://${host}/`).hostname;
  } catch {
    return null;
  }
}

/**
 * Whether the host is on a private network: an address in a private block (IPv4 or IPv6, in any
 * form the address bar reads), `localhost`, a name with no dot (`db`), or a name with a private
 * ending (`db.internal`, `nas.local`). False for public names and for what can't be read.
 */
export function isPrivateHost(host: string): boolean {
  const typed = host.trim().toLowerCase().replace(/\.$/, "");
  if (!typed) return false;
  // An address with a zone (`fe80::1%en0`) is private, whatever the address.
  if (typed.includes("%")) return true;
  const bare = typed.replace(/^\[/, "").replace(/\]$/, "");
  if (bare.includes(":")) {
    const address = canonical(`[${bare}]`)?.slice(1, -1);
    return !!address && ipVersion(address) === 6 && isPrivateAddress(address);
  }
  const name = canonical(bare);
  if (!name) return false;
  if (ipVersion(name) === 4) return isPrivateAddress(name);
  return isInternalName(name) || HINT_ENDINGS.some((ending) => name.endsWith(`.${ending}`));
}

/** The runner's refusal of a private host (apps/runner/src/sources/postgres.rs), on servers that don't allow them. */
const REFUSAL = /\bis on a private network\. This server doesn't allow sources on private networks\b/;

/** Whether a check failed because the server's runners don't reach private networks. */
export function isPrivateNetworkRefusal(message: string | null | undefined): boolean {
  return REFUSAL.test(message?.trim() ?? "");
}
