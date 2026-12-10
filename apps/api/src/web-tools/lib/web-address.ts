// The addresses web_fetch may read (contracts/web-tools.md, "Addresses"): public http and https
// pages only. Checked before the call, and again where the page was read after redirects, so a
// page that redirects somewhere private never reaches the agent. The same checks as the onboarding
// lookup's safe fetch and ALLOW_PRIVATE_MODEL_ENDPOINTS=false (model-providers/lib/private-endpoints.ts),
// whatever that setting says. Host names are looked up through DNS with a deadline and a few at a
// time (LookupGate), never on Node's thread pool, so a nameserver that never answers can't stall
// the API's other work. Framework-free.
import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress, type Resolve } from '../../model-providers/lib/private-endpoints.js';

/** The longest address web_fetch takes. */
export const MAX_URL_LENGTH = 2048;

/** Why an address isn't read. `busy`: too many lookups waited at once. */
export type AddressProblemKind = 'invalid' | 'scheme' | 'credentials' | 'port' | 'internal_name' | 'private_network' | 'not_found' | 'busy';

export interface AddressProblem {
  kind: AddressProblemKind;
  /** The host, as people read it. */
  host: string | null;
  /** The agent's words. */
  message: string;
}

/** Names that only mean something inside a network: never on the public web. */
const INTERNAL_SUFFIXES = ['localhost', 'local', 'internal', 'intranet', 'lan', 'home.arpa', 'corp'];

/** Whether a host name is an internal one: `localhost`, a name under an internal suffix, or a name of one label. */
export function isInternalName(host: string): boolean {
  const name = host.toLowerCase().replace(/\.+$/, '');
  if (!name || isIP(name)) return false;
  if (!name.includes('.')) return true;
  return INTERNAL_SUFFIXES.some((suffix) => name === suffix || name.endsWith(`.${suffix}`));
}

/** The host of a URL without IPv6 brackets, as people read it. */
export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

/** "acme.example" for "https://www.acme.example/x"; the text itself when it isn't an address. */
export function shownHost(url: string): string {
  try {
    return hostOf(new URL(url)).replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

// --- looking names up ---------------------------------------------------------------------------

/** Each DNS try's time, and how many tries, for one record type (c-ares's own timeout). */
export const LOOKUP_TRY_MS = 2_000;
export const LOOKUP_TRIES = 2;
/** The most one host's lookup may take, waiting for a turn included. */
export const LOOKUP_DEADLINE_MS = 5_000;
/**
 * Lookups at once, for the whole API. They run on c-ares's sockets, not Node's four pool threads,
 * so a slow nameserver costs only these turns; each caller's refused calls are capped too
 * (RefusedCalls), so one caller can't hold them all.
 */
export const LOOKUPS_AT_ONCE = 8;

const resolver = new Resolver({ timeout: LOOKUP_TRY_MS, tries: LOOKUP_TRIES });

/**
 * Every address a host name has in DNS: its A and AAAA records, asked at once through c-ares (its
 * own sockets and timeouts, never Node's thread pool, unlike `dns.lookup`). No answer for either is
 * an error, as `lookup`'s ENOTFOUND is.
 */
export const resolveAll: Resolve = async (host) => {
  const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
  const found = [...(v4.status === 'fulfilled' ? v4.value : []), ...(v6.status === 'fulfilled' ? v6.value : [])];
  if (found.length) return found;
  throw v4.status === 'rejected' ? v4.reason : new Error(`ENOTFOUND ${host}`);
};

/** A lookup that waited longer than its deadline for a turn. */
export class LookupBusy extends Error {}

/**
 * Lookups a few at a time, each within a deadline (the wait for a turn included). A lookup past
 * its deadline answers its caller as failed, but keeps its turn until the query itself ends (DNS's
 * own timeouts end it): a turn stands for a query in flight. One that never got a turn is `busy`.
 */
export class LookupGate {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly limits: { atOnce: number; deadlineMs: number } = { atOnce: LOOKUPS_AT_ONCE, deadlineMs: LOOKUP_DEADLINE_MS }) {}

  async lookup(resolve: Resolve, host: string): Promise<string[]> {
    const ends = Date.now() + this.limits.deadlineMs;
    await this.turn(ends);
    const query = Promise.resolve().then(() => resolve(host));
    void query.then(
      () => this.release(),
      () => this.release(),
    );
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        query,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`ETIMEOUT ${host}`)), Math.max(ends - Date.now(), 0));
          timer.unref?.();
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Lookups running now, and waiting for a turn (tests). */
  get load(): { active: number; waiting: number } {
    return { active: this.active, waiting: this.waiting.length };
  }

  private turn(ends: number): Promise<void> {
    if (this.active < this.limits.atOnce) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const go = () => {
        clearTimeout(timer);
        this.active++;
        resolve();
      };
      const timer = setTimeout(() => {
        const at = this.waiting.indexOf(go);
        if (at >= 0) this.waiting.splice(at, 1);
        reject(new LookupBusy('Too many lookups at once.'));
      }, Math.max(ends - Date.now(), 0));
      timer.unref?.();
      this.waiting.push(go);
    });
  }

  private release(): void {
    this.active--;
    this.waiting.shift()?.();
  }
}

/** The API's own gate: every web_fetch's lookups share it. */
export const LOOKUPS = new LookupGate();

// --- the checks -----------------------------------------------------------------------------------

/** Turns a URL into the address web_fetch reads, or the reason it won't. Checks the form only, not where the host is. */
export function parseWebAddress(raw: string): { url: URL } | { problem: AddressProblem } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { problem: { kind: 'invalid', host: null, message: `${raw.slice(0, 200)} isn't a web address.` } };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { problem: { kind: 'scheme', host: null, message: `Only http and https addresses are read, not ${url.protocol.replace(/:$/, '')}.` } };
  }
  const host = hostOf(url);
  if (url.username || url.password) return { problem: { kind: 'credentials', host, message: 'Addresses with a user name or password are not read.' } };
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (port !== 80 && port !== 443) return { problem: { kind: 'port', host, message: `Only the usual ports are read (80 and 443), not ${port}.` } };
  if (!host) return { problem: { kind: 'invalid', host: null, message: `${raw.slice(0, 200)} isn't a web address.` } };
  if (isInternalName(host)) return { problem: { kind: 'internal_name', host, message: `${host} is an internal address, so it isn't read.` } };
  return { url };
}

/**
 * The address web_fetch reads, as this server parsed it (`href`: what goes to the web service, so
 * no other parser reads it another way), or why it won't: its form (parseWebAddress), and every
 * address its host is or resolves to on the public internet. A host with any private address is
 * refused: a name can resolve to several, and the reader may pick any. A name that doesn't resolve
 * in time is refused too.
 */
export async function checkWebAddress(raw: string, resolve: Resolve = resolveAll, gate: LookupGate = LOOKUPS): Promise<{ href: string; host: string } | { problem: AddressProblem }> {
  const parsed = parseWebAddress(raw);
  if ('problem' in parsed) return parsed;
  const host = hostOf(parsed.url);
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await gate.lookup(resolve, host);
  } catch (error) {
    if (error instanceof LookupBusy) return { problem: { kind: 'busy', host, message: 'Too many web calls at once. Wait a minute and try again.' } };
    return { problem: { kind: 'not_found', host, message: `The address of ${host} could not be found.` } };
  }
  if (!addresses.length) return { problem: { kind: 'not_found', host, message: `The address of ${host} could not be found.` } };
  if (addresses.some(isPrivateAddress)) return { problem: { kind: 'private_network', host, message: `${host} is on a private network, so it isn't read.` } };
  return { href: parsed.url.href, host };
}

/** Why web_fetch won't read an address, or null when it may (checkWebAddress, without the address). */
export async function webAddressProblem(raw: string, resolve: Resolve = resolveAll, gate: LookupGate = LOOKUPS): Promise<AddressProblem | null> {
  const checked = await checkWebAddress(raw, resolve, gate);
  return 'problem' in checked ? checked.problem : null;
}

/**
 * Where a page was read and the hops on the way (the web service's `finalUrl` and `redirects`):
 * the first that web_fetch wouldn't read, with its reason, or null when all may be read. A hop this
 * server can't resolve passes for Otterflo Cloud's service, which checks every hop itself; for a
 * server's own (`strict`), it refuses the page: nothing here can say where that hop went.
 */
export async function redirectProblem(addresses: readonly string[], resolve: Resolve = resolveAll, options: { strict?: boolean; gate?: LookupGate } = {}): Promise<AddressProblem | null> {
  for (const address of addresses) {
    const problem = await webAddressProblem(address, resolve, options.gate);
    if (!problem) continue;
    if ((problem.kind === 'not_found' || problem.kind === 'busy') && !options.strict) continue;
    return problem;
  }
  return null;
}
