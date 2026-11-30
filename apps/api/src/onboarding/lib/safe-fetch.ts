// Fetches the public pages and images of a company's site for the onboarding lookup
// (contracts/onboarding.md, "Fetching safely"). The one place the API fetches URLs a person names,
// so every request, and every redirect, is checked: http(s) on ports 80 and 443 only, and never a
// private, loopback, link-local or other non-public address, whatever ALLOW_PRIVATE_MODEL_ENDPOINTS
// says. The connection goes to the address that was checked, so a name can't resolve somewhere
// else between the check and the connection. Framework-free.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { isPrivateAddress, type Resolve } from '../../model-providers/lib/private-endpoints.js';

export type FetchKind = 'html' | 'image' | 'manifest';

export type FetchErrorCode =
  | 'private_address'
  | 'refused'
  | 'unreachable'
  | 'timeout'
  | 'too_many_redirects'
  | 'not_html'
  | 'http_error'
  | 'too_large';

export class FetchError extends Error {
  constructor(
    readonly code: FetchErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface FetchPolicy {
  /** Every address a host name resolves to. */
  resolve: Resolve;
  /**
   * Where to connect for an address that passed the check. Production connects to the address
   * itself; the tests point their invented public addresses at a local server. Null refuses the
   * connection.
   */
  dial?: (address: string, port: number) => { host: string; port: number } | null;
  /** Per request: connecting, the headers and the whole body. */
  timeoutMs: number;
  /** Per response, decompressed. A page past it is cut there; an image or manifest is refused. */
  maxBytes: number;
  maxManifestBytes: number;
  maxRedirects: number;
  userAgent: string;
}

export const LOOKUP_USER_AGENT = 'Mozilla/5.0 (compatible; OtterfloBot/1.0; +https://otterflo.com/bot) company lookup';

const resolveAll: Resolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map((found) => found.address);

export const DEFAULT_FETCH_POLICY: FetchPolicy = {
  resolve: resolveAll,
  timeoutMs: 5_000,
  maxBytes: 2 * 1024 * 1024,
  maxManifestBytes: 256 * 1024,
  maxRedirects: 3,
  userAgent: LOOKUP_USER_AGENT,
};

export interface Fetched {
  /** Where the body came from, after redirects. */
  url: string;
  status: number;
  mediaType: string;
  body: Buffer;
  /** The page was longer than `maxBytes` and was cut there (pages only). */
  truncated: boolean;
}

const MEDIA_TYPES: Record<FetchKind, readonly string[]> = {
  html: ['text/html', 'application/xhtml+xml'],
  image: ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'],
  manifest: ['application/manifest+json', 'application/json', 'application/x-web-app-manifest+json'],
};

const ACCEPT: Record<FetchKind, string> = {
  html: 'text/html,application/xhtml+xml;q=0.9',
  image: 'image/png,image/svg+xml,image/webp,image/jpeg,image/gif,image/x-icon;q=0.8',
  manifest: 'application/manifest+json,application/json;q=0.9',
};

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** The parts of a URL the fetcher connects to, once checked. */
interface Target {
  host: string;
  port: number;
  /** The address that passed the check. */
  address: string;
}

export class SafeFetcher {
  constructor(private readonly policy: FetchPolicy = DEFAULT_FETCH_POLICY) {}

  /**
   * GETs `url`, following at most `maxRedirects` redirects, each one checked like the first. Each
   * request (connecting, headers and body) gets `timeoutMs`, and nothing runs past `deadline`.
   */
  async fetch(url: string, kind: FetchKind, deadline = Number.POSITIVE_INFINITY): Promise<Fetched> {
    let current: URL;
    try {
      current = new URL(url);
    } catch {
      throw new FetchError('refused', `${url} is not a web address.`);
    }
    for (let redirects = 0; ; redirects++) {
      const started = Date.now();
      const ends = Math.min(started + this.policy.timeoutMs, deadline);
      if (ends <= started) throw new FetchError('timeout', `${hostOf(current)} took too long to answer.`);
      const target = await this.check(current, ends);
      const budget = ends - Date.now();
      if (budget <= 0) throw new FetchError('timeout', `${hostOf(current)} took too long to answer.`);
      const response = await this.request(current, target, kind, budget);
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.location;
        response.stream.destroy();
        if (!location) throw new FetchError('http_error', `${current.href} redirected nowhere.`);
        if (redirects >= this.policy.maxRedirects) {
          throw new FetchError('too_many_redirects', `${hostOf(current)} redirected more than ${this.policy.maxRedirects} times.`);
        }
        try {
          current = new URL(location, current);
        } catch {
          throw new FetchError('refused', `${current.href} redirected to an address that isn't one.`);
        }
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        response.stream.destroy();
        throw new FetchError('http_error', `${current.href} answered ${response.status}.`);
      }
      const mediaType = (String(response.headers['content-type'] ?? '').split(';')[0] ?? '').trim().toLowerCase();
      if (!MEDIA_TYPES[kind].includes(mediaType)) {
        response.stream.destroy();
        throw new FetchError(
          kind === 'html' ? 'not_html' : 'refused',
          kind === 'html' ? `${current.href} isn't a web page.` : `${current.href} isn't ${kind === 'image' ? 'an image' : 'a web manifest'}.`,
        );
      }
      const cap = kind === 'manifest' ? this.policy.maxManifestBytes : this.policy.maxBytes;
      const { body, truncated } = await this.read(response, cap, current, kind === 'html', ends);
      return { url: current.href, status: response.status, mediaType, body, truncated };
    }
  }

  /**
   * Checks a URL before connecting: http or https, ports 80 and 443, no user name or password, and
   * every address its host is or resolves to on the public internet. Returns the address to use.
   */
  private async check(url: URL, ends: number): Promise<Target> {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new FetchError('refused', `Only http and https addresses are read, not ${url.protocol.replace(/:$/, '')}.`);
    }
    if (url.username || url.password) throw new FetchError('refused', 'Addresses with a user name or password are not read.');
    const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
    if (port !== 80 && port !== 443) throw new FetchError('refused', `Only the usual ports are read (80 and 443), not ${port}.`);
    const host = hostOf(url);
    let addresses: string[];
    try {
      addresses = isIP(host) ? [host] : await withDeadline(this.policy.resolve(host), ends, host);
    } catch (error) {
      if (error instanceof FetchError) throw error;
      throw new FetchError('unreachable', `The address of ${host} could not be found.`);
    }
    if (!addresses.length) throw new FetchError('unreachable', `The address of ${host} could not be found.`);
    // Any private address refuses the host: a name can resolve to several, and the client may pick any.
    if (addresses.some(isPrivateAddress)) {
      throw new FetchError('private_address', `${host} is on a private network, so it isn't read.`);
    }
    return { host, port, address: addresses[0]! };
  }

  private request(url: URL, target: Target, kind: FetchKind, budget: number): Promise<{ status: number; headers: http.IncomingHttpHeaders; stream: http.IncomingMessage }> {
    const dial = this.policy.dial ? this.policy.dial(target.address, target.port) : { host: target.address, port: target.port };
    if (!dial) return Promise.reject(new FetchError('unreachable', `${target.host} couldn't be reached.`));
    const secure = url.protocol === 'https:';
    const options: https.RequestOptions = {
      host: dial.host,
      port: dial.port,
      method: 'GET',
      path: `${url.pathname}${url.search}`,
      headers: {
        host: url.host,
        'user-agent': this.policy.userAgent,
        accept: ACCEPT[kind],
        'accept-encoding': 'gzip, deflate, br',
        'accept-language': 'en',
      },
      // A fresh connection each time: nothing pooled, no cookies.
      agent: false,
      ...(secure ? { servername: isIP(target.host) ? undefined : target.host, rejectUnauthorized: true } : {}),
    };
    return new Promise((resolve, reject) => {
      const request = (secure ? https : http).request(options, (response) => {
        // What is left of the budget covers the body (read()).
        clearTimeout(timer);
        resolve({ status: response.statusCode ?? 0, headers: response.headers, stream: response });
      });
      const timer = setTimeout(() => request.destroy(new FetchError('timeout', `${target.host} took too long to answer.`)), budget);
      request.on('error', (error) => {
        clearTimeout(timer);
        reject(error instanceof FetchError ? error : new FetchError('unreachable', `${target.host} couldn't be reached.`));
      });
      request.end();
    });
  }

  /** Reads a body, decompressed, up to `cap` bytes. A page is cut there; anything else is refused. */
  private async read(
    response: { headers: http.IncomingHttpHeaders; stream: http.IncomingMessage },
    cap: number,
    url: URL,
    cutPages: boolean,
    ends: number,
  ): Promise<{ body: Buffer; truncated: boolean }> {
    const encoding = String(response.headers['content-encoding'] ?? 'identity').trim().toLowerCase();
    let stream: Readable = response.stream;
    if (encoding === 'gzip' || encoding === 'x-gzip') stream = response.stream.pipe(zlib.createGunzip());
    else if (encoding === 'deflate') stream = response.stream.pipe(zlib.createInflate());
    else if (encoding === 'br') stream = response.stream.pipe(zlib.createBrotliDecompress());
    else if (encoding !== 'identity' && encoding !== '') {
      response.stream.destroy();
      throw new FetchError('refused', `${url.href} came in an encoding that isn't read (${encoding}).`);
    }
    const deadline = setTimeout(
      () => stream.destroy(new FetchError('timeout', `${hostOf(url)} took too long to answer.`)),
      Math.max(0, ends - Date.now()),
    );
    const chunks: Buffer[] = [];
    let size = 0;
    let truncated = false;
    try {
      for await (const chunk of stream) {
        const buffer = chunk as Buffer;
        if (size + buffer.length > cap) {
          if (!cutPages) throw new FetchError('too_large', `${url.href} is larger than ${Math.round(cap / 1024)} KB.`);
          chunks.push(buffer.subarray(0, cap - size));
          size = cap;
          truncated = true;
          break;
        }
        chunks.push(buffer);
        size += buffer.length;
      }
    } catch (error) {
      if (error instanceof FetchError) throw error;
      throw new FetchError('unreachable', `${hostOf(url)} stopped answering.`);
    } finally {
      clearTimeout(deadline);
      stream.destroy();
      response.stream.destroy();
    }
    return { body: Buffer.concat(chunks, size), truncated };
  }
}

/** A DNS answer, or a timeout once the request's time is up. */
function withDeadline<T>(work: Promise<T>, ends: number, host: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FetchError('timeout', `${host} took too long to answer.`)), Math.max(0, ends - Date.now()));
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A URL's host name, without IPv6 brackets. */
function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
}
