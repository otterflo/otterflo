// Where a mail connection goes (contracts/plugins.md, "IMAP mailboxes": ALLOW_PRIVATE_MAIL_HOSTS).
// A host is a name or an IP address. It is resolved once, here, and the client connects to the
// address that was checked, with the host name as the TLS server name, so a name can't resolve
// somewhere else between the check and the connection. With private hosts off, a host that is,
// or resolves to, a private, loopback, link-local, unique-local, shared (CGNAT), multicast or
// unspecified address is refused: the same list as model endpoints' (isPrivateAddress), IPv4,
// IPv6 and IPv4-mapped IPv6 alike. Framework-free.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress, type Resolve } from '../../../model-providers/lib/private-endpoints.js';
import { MailProblemError } from './checks.js';

export interface HostGuardOptions {
  allowPrivateHosts: boolean;
  /** Every address a name resolves to (tests pass their own). */
  resolve?: Resolve;
  /** How long the name may take to resolve. */
  timeoutMs?: number;
}

export interface MailTarget {
  /** The host as given, lower case, without brackets or a final dot. */
  host: string;
  /** The address to connect to: checked, IPv4 first. */
  address: string;
  /** TLS server name (SNI and the certificate check): the host name; undefined for an IP address. */
  servername: string | undefined;
}

const resolveAll: Resolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map((found) => found.address);

const HOST_NAME = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** A host as typed, tidied: lower case, no IPv6 brackets, no final dot. */
export function normalizeMailHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
}

/**
 * The address to connect to for `host`, or MailProblemError: `host_not_allowed` for a private
 * address with private hosts off, `unreachable` for a name that can't be resolved.
 */
export async function resolveMailHost(host: string, options: HostGuardOptions): Promise<MailTarget> {
  const name = normalizeMailHost(host);
  const literal = isIP(name) !== 0;
  if (!literal && !HOST_NAME.test(name)) {
    throw new MailProblemError('unreachable', 'not_found', `${name} isn't a host name.`);
  }
  let addresses: string[];
  try {
    addresses = literal ? [name] : await withTimeout((options.resolve ?? resolveAll)(name), options.timeoutMs ?? 5_000);
  } catch {
    throw new MailProblemError('unreachable', 'not_found', `The address of ${name} could not be found.`);
  }
  if (!addresses.length) throw new MailProblemError('unreachable', 'not_found', `The address of ${name} could not be found.`);
  // Any private address refuses the host: a name can resolve to several.
  if (!options.allowPrivateHosts && addresses.some(isPrivateAddress)) {
    throw new MailProblemError('host_not_allowed', 'private_host', `${name} is on a private network.`);
  }
  const address = addresses.find((found) => isIP(found) === 4) ?? addresses[0]!;
  return { host: name, address, servername: literal ? undefined : name };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
