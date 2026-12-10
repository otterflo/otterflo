// The HTTP side of an answer's model call: a POST whose answer is read as it streams, stopped by
// an AbortSignal. With private endpoints off (ALLOW_PRIVATE_MODEL_ENDPOINTS=false) the host is
// checked as the connection is made, against the address it connects to, as the runner's model
// proxy does, so a name can't point somewhere private between a check and the call. Redirects
// are never followed. A call counts as sent (the provider may have it, so it may be charged) once
// its connection is made: TCP's for http, TLS's handshake for https. One stopped before that
// reached nobody. Framework-free.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { isPrivateAddress } from '../../model-providers/lib/private-endpoints.js';

export class ModelHttpError extends Error {
  constructor(
    readonly code: 'private_address' | 'unreachable' | 'timeout' | 'aborted',
    message: string,
    /** The call may have reached the provider (it is counted then); false when no connection was made. */
    readonly sent = true,
  ) {
    super(message);
    this.name = 'ModelHttpError';
  }
}

/** Errors from before a connection was made: the provider never saw the call. */
const NOT_CONNECTED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EPRIVATE', 'ERR_INVALID_URL']);

export interface StreamedResponse {
  status: number;
  /** Its headers, names in lower case, one value each. A fake may leave them out. */
  headers?: Readonly<Record<string, string>>;
  /** The body as text, as it comes. Reading stops when the signal aborts. */
  chunks: AsyncIterable<string>;
  /** The whole body, at most 64 KiB, for an error. */
  text(): Promise<string>;
}

export interface PostOptions {
  signal: AbortSignal;
  /** False refuses hosts that are, or resolve to, private addresses. */
  allowPrivate: boolean;
  /** Until the response's headers arrive. */
  headersTimeoutMs?: number;
  /** POST unless said (dictation's engines also read and delete with GET and DELETE). */
  method?: 'POST' | 'GET' | 'DELETE';
}

const ERROR_BODY_BYTES = 64 * 1024;

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A lookup that answers only public addresses, for Node's connection to use. */
function publicLookup(hostname: string, options: { all?: boolean }, callback: LookupCallback): void {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error, options.all ? [] : '', undefined);
    const found = addresses.find((address) => isPrivateAddress(address.address));
    if (found || !addresses.length) {
      const refused = Object.assign(new Error(`${hostname} is on a private network. This server doesn't allow model endpoints on private networks.`), { code: 'EPRIVATE' });
      return callback(refused, options.all ? [] : '', undefined);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
}

/** POSTs `body` to `url` and answers once the response's headers arrive. */
export function postStream(url: string, headers: Record<string, string>, body: string, options: PostOptions): Promise<StreamedResponse> {
  return postBody(url, headers, body, options);
}

/** postStream, for a body of bytes too (dictation's multipart form), or none (`options.method` GET or DELETE). */
export function postBody(url: string, headers: Record<string, string>, body: string | Buffer | null, options: PostOptions): Promise<StreamedResponse> {
  const target = new URL(url);
  const host = target.hostname.replace(/^\[|\]$/g, '');
  if (!options.allowPrivate && isIP(host) && isPrivateAddress(host)) {
    return Promise.reject(new ModelHttpError('private_address', `${host} is on a private network. This server doesn't allow model endpoints on private networks.`, false));
  }
  const client = target.protocol === 'https:' ? https : target.protocol === 'http:' ? http : null;
  if (!client) return Promise.reject(new ModelHttpError('unreachable', `${target.protocol} is not an address a model can be called at.`, false));
  if (options.signal.aborted) return Promise.reject(new ModelHttpError('aborted', 'The answer was canceled.', false));

  return new Promise<StreamedResponse>((resolve, reject) => {
    let settled = false;
    // Until the connection is made, the provider can't have the call.
    let connected = false;
    const fail = (error: ModelHttpError) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const request = client.request(
      target,
      {
        method: options.method ?? 'POST',
        headers: body === null ? headers : { ...headers, 'content-length': String(Buffer.byteLength(body)) },
        ...(options.allowPrivate ? {} : { lookup: publicLookup as unknown as typeof dnsLookup }),
        agent: false,
      },
      (response) => {
        clearTimeout(timer);
        if (settled) {
          response.destroy();
          return;
        }
        settled = true;
        const responseHeaders: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.headers)) {
          if (value !== undefined) responseHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
        }
        response.setEncoding('utf8');
        const chunks: AsyncIterable<string> = {
          async *[Symbol.asyncIterator]() {
            for await (const chunk of response) {
              if (options.signal.aborted) return;
              yield chunk as string;
            }
          },
        };
        resolve({
          status: response.statusCode ?? 0,
          headers: responseHeaders,
          chunks,
          async text() {
            let text = '';
            for await (const chunk of chunks) {
              text += chunk;
              if (text.length >= ERROR_BODY_BYTES) break;
            }
            return text.slice(0, ERROR_BODY_BYTES);
          },
        });
      },
    );
    request.on('socket', (socket) => {
      socket.once(target.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
        connected = true;
      });
    });
    const timer = setTimeout(() => {
      fail(new ModelHttpError('timeout', 'The model took too long to answer.', connected));
      request.destroy();
    }, options.headersTimeoutMs ?? 30_000);
    const onAbort = () => {
      clearTimeout(timer);
      fail(new ModelHttpError('aborted', 'The answer was canceled.', connected));
      request.destroy();
    };
    options.signal.addEventListener('abort', onAbort, { once: true });
    request.on('close', () => options.signal.removeEventListener('abort', onAbort));
    request.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (error.code === 'EPRIVATE') return fail(new ModelHttpError('private_address', error.message, false));
      fail(new ModelHttpError('unreachable', `The model's address can't be reached (${error.code ?? error.message}).`, connected && !NOT_CONNECTED.has(error.code ?? '')));
    });
    if (body === null) request.end();
    else request.end(body);
  });
}
