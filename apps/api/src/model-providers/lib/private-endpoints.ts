// Model endpoints on private networks, for ALLOW_PRIVATE_MODEL_ENDPOINTS=false. Framework-free.
// What counts as private is @otterflo/net-policy's (packages/net-policy/blocked.json): the runner
// checks again when it calls a model, by the same file, and Otterflo Cloud's web service refuses
// the same ranges, so a web fetch is judged alike on both sides (contracts/web-tools.md).
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress } from '@otterflo/net-policy';

export { isPrivateAddress };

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
