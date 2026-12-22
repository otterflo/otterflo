// The one way the API reaches a custom plugin's MCP server and its sign-in endpoints: a fetch
// (the MCP SDK's FetchLike) that refuses private and internal addresses. Every request is checked,
// redirects included: http or https (https only unless private servers are allowed), no user name
// or password in the address, no name that only means something inside a network (`localhost`,
// `printer.local`, `db`), and no address off the public internet (@otterflo/net-policy's list, the
// same as model endpoints', web_fetch's and mail hosts'). A name is resolved as the connection is
// made, and the connection goes to the address that was checked, so a name can't point somewhere
// private between a check and the call. Framework-free.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { Readable, Transform } from 'node:stream';
import { isInternalName } from '@otterflo/net-policy';
import { isPrivateAddress, type Resolve } from '../../model-providers/lib/private-endpoints.js';

export type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;

export type AddressProblemKind = 'invalid' | 'scheme' | 'credentials' | 'internal_name' | 'private_address' | 'not_found';

/** Why an address is refused; `kind` says which check. */
export class AddressRefusedError extends Error {
  constructor(
    readonly kind: AddressProblemKind,
    message: string,
  ) {
    super(message);
    this.name = 'AddressRefusedError';
  }
}

export interface GuardOptions {
  /** ALLOW_PRIVATE_MCP_SERVERS: private and internal addresses, and plain http, pass. */
  allowPrivate: boolean;
  /** Every address a name resolves to (tests pass their own). */
  resolve?: Resolve;
  /** Until a response's headers arrive. */
  headersTimeoutMs?: number;
  /** Most bytes one response body may have; a longer one is cut off with an error. */
  maxBytes?: number;
  /** Redirects a GET follows, each one checked like the first. Other methods never follow one. */
  maxRedirects?: number;
}

const DEFAULT_HEADERS_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const resolveAll: Resolve = (host) =>
  new Promise((resolve, reject) => dnsLookup(host, { all: true, verbatim: true }, (error, found) => (error ? reject(error) : resolve(found.map((one) => one.address)))));

const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').toLowerCase();

/**
 * Why `raw` can't be a custom plugin's address, or null when its form may be: its scheme, a user
 * name or password, an internal name or a private address written as one. Resolving the name is
 * left to the connection (guardedFetch).
 */
export function addressProblem(raw: string | URL, allowPrivate: boolean): AddressRefusedError | null {
  let url: URL;
  try {
    url = typeof raw === 'string' ? new URL(raw) : raw;
  } catch {
    return new AddressRefusedError('invalid', `${String(raw).slice(0, 200)} isn't a web address.`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return new AddressRefusedError('scheme', 'A server’s address starts with https://.');
  if (url.protocol === 'http:' && !allowPrivate) return new AddressRefusedError('scheme', 'A server’s address starts with https://, not http://.');
  if (url.username || url.password) return new AddressRefusedError('credentials', 'Leave the user name and password out of the address.');
  const host = hostOf(url);
  if (!host) return new AddressRefusedError('invalid', `${url.href.slice(0, 200)} isn't a web address.`);
  if (allowPrivate) return null;
  if (isIP(host) ? isPrivateAddress(host) : isInternalName(host)) {
    return new AddressRefusedError(isIP(host) ? 'private_address' : 'internal_name', `${host} is on a private network. Custom plugins must be on the public internet.`);
  }
  return null;
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A lookup for Node's connection that answers only public addresses (any private one refuses the host). */
function publicLookup(resolve: Resolve) {
  return (hostname: string, options: { all?: boolean }, callback: LookupCallback): void => {
    resolve(hostname).then(
      (addresses) => {
        const empty = options.all ? [] : '';
        if (!addresses.length) return callback(Object.assign(new Error(`The address of ${hostname} could not be found.`), { code: 'ENOTFOUND' }), empty);
        if (addresses.some(isPrivateAddress)) {
          return callback(Object.assign(new Error(`${hostname} is on a private network. Custom plugins must be on the public internet.`), { code: 'EPRIVATE' }), empty);
        }
        const found = addresses.map((address) => ({ address, family: isIP(address) }));
        if (options.all) return callback(null, found);
        callback(null, found[0]!.address, found[0]!.family);
      },
      (error: unknown) => callback(Object.assign(new Error(`The address of ${hostname} could not be found.`), { code: (error as { code?: string })?.code ?? 'ENOTFOUND' }), options.all ? [] : ''),
    );
  };
}

function bodyOf(body: RequestInit['body']): Buffer | null {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf8');
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  throw new TypeError('This request body is not supported.');
}

/** A body stream that fails once it passes `max` bytes. */
function capped(stream: http.IncomingMessage, max: number): Readable {
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > max) return done(new Error(`The server's answer is larger than ${Math.round(max / 1024 / 1024)} MB.`));
      done(null, chunk);
    },
  });
  stream.on('error', (error) => limit.destroy(error));
  return stream.pipe(limit);
}

/** One request, no redirects followed. */
function requestOnce(url: URL, init: RequestInit, options: Required<Pick<GuardOptions, 'allowPrivate' | 'headersTimeoutMs' | 'maxBytes'>> & { resolve: Resolve }): Promise<Response> {
  const problem = addressProblem(url, options.allowPrivate);
  if (problem) return Promise.reject(problem);
  const signal = init.signal ?? undefined;
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('The request was canceled.'));
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, name) => {
    headers[name] = value;
  });
  const body = bodyOf(init.body);
  if (body) headers['content-length'] = String(body.length);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, response?: Response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(response!);
    };
    const request = client.request(
      url,
      {
        method: (init.method ?? 'GET').toUpperCase(),
        headers,
        agent: false,
        ...(options.allowPrivate ? {} : { lookup: publicLookup(options.resolve) as unknown as typeof dnsLookup }),
      },
      (incoming) => {
        const status = incoming.statusCode ?? 0;
        const out = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue;
          for (const one of Array.isArray(value) ? value : [value]) out.append(name, one);
        }
        const empty = status === 204 || status === 205 || status === 304 || (init.method ?? 'GET').toUpperCase() === 'HEAD';
        if (empty) incoming.resume();
        const stream = empty ? null : (Readable.toWeb(capped(incoming, options.maxBytes)) as unknown as ReadableStream<Uint8Array>);
        if (status < 200 || status > 599) {
          incoming.destroy();
          return finish(new Error(`The server answered ${status}.`));
        }
        finish(null, new Response(stream, { status, statusText: incoming.statusMessage ?? '', headers: out }));
      },
    );
    const onAbort = () => {
      request.destroy();
      finish(signal?.reason instanceof Error ? signal.reason : new Error('The request was canceled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      request.destroy();
      finish(new Error(`${url.host} took too long to answer.`));
    }, options.headersTimeoutMs);
    request.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EPRIVATE') return finish(new AddressRefusedError('private_address', error.message));
      if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') return finish(new AddressRefusedError('not_found', `The address of ${url.hostname} could not be found.`));
      finish(error);
    });
    if (body) request.write(body);
    request.end();
  });
}

/**
 * A fetch for custom plugins' servers: every address checked (addressProblem, then each address the
 * name resolves to as the connection is made). A GET follows up to `maxRedirects` redirects, each
 * one checked; any other method answers the redirect as it came.
 */
export function guardedFetch(options: GuardOptions): FetchLike {
  const settings = {
    allowPrivate: options.allowPrivate,
    resolve: options.resolve ?? resolveAll,
    headersTimeoutMs: options.headersTimeoutMs ?? DEFAULT_HEADERS_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
  };
  const maxRedirects = options.maxRedirects ?? 3;
  return async (input, init = {}) => {
    let url = typeof input === 'string' ? new URL(input) : new URL(input.href);
    const method = (init.method ?? 'GET').toUpperCase();
    for (let hops = 0; ; hops += 1) {
      const response = await requestOnce(url, init, settings);
      if (method !== 'GET' || init.redirect === 'manual' || !REDIRECTS.has(response.status)) return response;
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => undefined);
      if (!location) return response;
      if (hops >= maxRedirects) throw new Error(`${url.host} redirected more than ${maxRedirects} times.`);
      url = new URL(location, url);
    }
  };
}
