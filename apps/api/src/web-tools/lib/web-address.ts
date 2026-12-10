// The addresses web_fetch may read (contracts/web-tools.md, "Addresses"): public http and https
// pages only. Checked before the call, and again where the page was read after redirects, so a
// page that redirects somewhere private never reaches the agent. The same checks as the onboarding
// lookup's safe fetch and ALLOW_PRIVATE_MODEL_ENDPOINTS=false (model-providers/lib/private-endpoints.ts),
// whatever that setting says. Framework-free.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress, type Resolve } from '../../model-providers/lib/private-endpoints.js';

/** The longest address web_fetch takes. */
export const MAX_URL_LENGTH = 2048;

/** Why an address isn't read. */
export type AddressProblemKind = 'invalid' | 'scheme' | 'credentials' | 'port' | 'internal_name' | 'private_network' | 'not_found';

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

/** Every address a host name resolves to, from the system's resolver. */
export const resolveAll: Resolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map((found) => found.address);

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
 * Why web_fetch won't read an address, or null when it may: its form (parseWebAddress), and every
 * address its host is or resolves to on the public internet. A host with any private address is
 * refused: a name can resolve to several, and the reader may pick any. A name that doesn't
 * resolve is refused too.
 */
export async function webAddressProblem(raw: string, resolve: Resolve = resolveAll): Promise<AddressProblem | null> {
  const parsed = parseWebAddress(raw);
  if ('problem' in parsed) return parsed.problem;
  const host = hostOf(parsed.url);
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch {
    return { kind: 'not_found', host, message: `The address of ${host} could not be found.` };
  }
  if (!addresses.length) return { kind: 'not_found', host, message: `The address of ${host} could not be found.` };
  if (addresses.some(isPrivateAddress)) return { kind: 'private_network', host, message: `${host} is on a private network, so it isn't read.` };
  return null;
}

/**
 * Where a page was read and the hops on the way (the web service's `finalUrl` and `redirects`):
 * the first that web_fetch wouldn't read, with its reason, or null when all may be read.
 */
export async function redirectProblem(addresses: readonly string[], resolve: Resolve = resolveAll): Promise<AddressProblem | null> {
  for (const address of addresses) {
    const problem = await webAddressProblem(address, resolve);
    // A hop the reader reached but this server can't find is no reason to drop the page; anything private is.
    if (problem && problem.kind !== 'not_found') return problem;
  }
  return null;
}
