// The model proxy: how coding agents in sandboxes call models without ever holding a real key.
//
// Each run gets a random proxy token and a base URL (`open`). The agent sends its model calls
// here with the token as its API key. The proxy checks the token, refuses calls once the run's
// budget is spent, puts the run's model (or its fast model) in the call, injects the workspace's real key (or the
// development key) and forwards the call to the provider, streaming the answer back as it comes.
// It reads the token counts on the way through and adds them to the run's usage.
//
// It speaks the Anthropic Messages API and the OpenAI-style APIs (Chat Completions, Responses),
// which covers Anthropic, OpenAI, Mistral and any OpenAI-compatible endpoint. Tokens live in this
// process only, never in Redis or the database, and stop working when the run ends.
import { randomBytes } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { isIP } from 'node:net';
import type { Logger } from '../log.js';
import { describeError } from '../log.js';
import type { StepUsage } from '../models/cost.js';
import { isPrivateAddress } from '../models/endpoints.js';
import { UsageReader } from './usage.js';

/** Where a run's model calls go. */
export interface ProxyRoute {
  /** The API the agent speaks: Anthropic Messages, or OpenAI-style (Chat Completions, Responses). */
  api: 'anthropic' | 'openai';
  /** The provider's base URL: the API root for Anthropic (no /v1), the base with /v1 for OpenAI-style APIs. */
  baseUrl: string;
  /** The real key. It never leaves this process. Null for endpoints that take none. */
  apiKey: string | null;
  /** The run's model. Every call is made with it, whatever the agent asked for, except calls for `fastModel`. */
  model: string;
  /**
   * The model for the agent's small, quick calls (Claude Code's small fast model, on the same
   * provider). A call that asks for it keeps it. Default: `model`.
   */
  fastModel?: string;
}

export interface ProxyRun {
  runId: string;
  route: ProxyRoute;
  /** Each finished call's tokens and the model that made them, for the run's usage and budget. */
  onUsage(usage: StepUsage, model: string): void;
  /** Why calls are refused now, such as a spent budget; null while they may go through. */
  refusal(): string | null;
}

export interface ModelProxyOptions {
  host: string;
  /** 0 picks a free port (tests). */
  port: number;
  /** The proxy as sandboxes reach it, such as http://models.otterflo.internal:4310. Default: where it listens. */
  publicUrl?: string;
  /** ALLOW_PRIVATE_MODEL_ENDPOINTS: when false, calls to private addresses are refused when connecting. */
  allowPrivateEndpoints: boolean;
  log: Logger;
}

/** Calls the proxy forwards, by API: method and path after the base URL. Everything else is refused. */
const ROUTES: Record<ProxyRoute['api'], Array<{ method: string; path: RegExp; body: boolean }>> = {
  anthropic: [
    { method: 'POST', path: /^\/messages$/, body: true },
    { method: 'POST', path: /^\/messages\/count_tokens$/, body: true },
    { method: 'GET', path: /^\/models(\/[A-Za-z0-9._:-]+)?$/, body: false },
  ],
  openai: [
    { method: 'POST', path: /^\/chat\/completions$/, body: true },
    { method: 'POST', path: /^\/responses$/, body: true },
    { method: 'POST', path: /^\/responses\/compact$/, body: true },
    { method: 'GET', path: /^\/responses\/[A-Za-z0-9_-]+$/, body: false },
    { method: 'POST', path: /^\/responses\/[A-Za-z0-9_-]+\/cancel$/, body: false },
    { method: 'GET', path: /^\/models(\/[A-Za-z0-9._:/-]+)?$/, body: false },
  ],
};

/** Request headers passed on to the provider. The agent's own key and cookies never are. */
const FORWARDED_REQUEST_HEADERS = ['content-type', 'accept', 'anthropic-version', 'anthropic-beta', 'openai-beta', 'user-agent'];
/** Response headers not passed back: hop-by-hop ones, and cookies. */
const DROPPED_RESPONSE_HEADERS = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'set-cookie', 'upgrade']);
const MAX_BODY_BYTES = 32 * 1024 * 1024;
/** A model call that sends nothing for this long is cut off. */
const IDLE_MS = 10 * 60_000;
const TOKEN_PREFIX = 'ofp_';

class ProxyError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * An error both SDKs read: Anthropic's shape (`type`, `error.type`), with `error.message` that
 * OpenAI-style clients read too.
 */
function sendError(res: http.ServerResponse, error: ProxyError): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(error.status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ type: 'error', error: { type: error.type, code: error.type, message: error.message } }));
}

function tokenOf(req: http.IncomingMessage): string | null {
  const key = req.headers['x-api-key'];
  if (typeof key === 'string' && key.startsWith(TOKEN_PREFIX)) return key.trim();
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && /^bearer\s+/i.test(authorization)) {
    const token = authorization.replace(/^bearer\s+/i, '').trim();
    if (token.startsWith(TOKEN_PREFIX)) return token;
  }
  return null;
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new ProxyError(413, 'request_too_large', `A model call may send at most ${MAX_BODY_BYTES / 1024 / 1024} MiB.`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export class ModelProxy {
  private readonly runs = new Map<string, ProxyRun>();
  private readonly server: http.Server;
  private readonly options: ModelProxyOptions;

  constructor(options: ModelProxyOptions) {
    this.options = options;
    this.server = http.createServer((req, res) => {
      void this.handle(req, res).catch((error: unknown) => {
        if (error instanceof ProxyError) sendError(res, error);
        else {
          this.options.log.warn(`Model proxy: ${describeError(error)}`);
          sendError(res, new ProxyError(502, 'api_error', "Otterflo's model proxy could not reach the model. Try again in a moment."));
        }
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.options.port, this.options.host, () => {
        this.server.off('error', reject);
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    this.runs.clear();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Where the proxy listens, for tests. */
  get localUrl(): string {
    const address = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  /**
   * Lets a run call models through the proxy. Returns its token, which the agent sends as its
   * API key, and the base URL to send calls to: the root for Anthropic (the agent adds /v1),
   * and the root with /v1 for OpenAI-style APIs.
   */
  open(run: ProxyRun): { token: string; baseUrl: string } {
    const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    this.runs.set(token, run);
    const base = (this.options.publicUrl ?? this.localUrl).replace(/\/+$/, '');
    return { token, baseUrl: run.route.api === 'anthropic' ? base : `${base}/v1` };
  }

  /** Ends a run's token. Calls with it are refused from now on. */
  close(token: string): void {
    this.runs.delete(token);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const token = tokenOf(req);
    const run = token ? this.runs.get(token) : undefined;
    if (!run) throw new ProxyError(401, 'authentication_error', 'This model token is not valid, or its run has ended.');

    const url = new URL(req.url ?? '/', 'http://proxy');
    // Agents add /v1 or not depending on their convention; both reach the same call.
    const path = url.pathname.replace(/^(\/v1)+(?=\/|$)/, '') || '/';
    const method = req.method ?? 'GET';
    const route = ROUTES[run.route.api].find((item) => item.method === method && item.path.test(path));
    if (!route) throw new ProxyError(404, 'not_found_error', `Otterflo's model proxy does not forward ${method} ${path}.`);

    const refusal = run.refusal();
    if (refusal) throw new ProxyError(403, 'permission_error', refusal);

    let body: Buffer | undefined;
    let model = run.route.model;
    if (route.body) ({ body, model } = this.rewrite(await readBody(req), run.route, path));

    const target = new URL(`${run.route.baseUrl.replace(/\/+$/, '')}${run.route.api === 'anthropic' ? '/v1' : ''}${path}${url.search}`);
    await this.forward(req, res, run, target, body, model);
  }

  /**
   * The run's model in every call, or its fast model for a call that asks for that; OpenAI-style
   * streams also report their usage at the end.
   */
  private rewrite(raw: Buffer, route: ProxyRoute, path: string): { body: Buffer; model: string } {
    if (raw.length === 0) return { body: raw, model: route.model };
    let call: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw.toString('utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      call = parsed as Record<string, unknown>;
    } catch {
      throw new ProxyError(400, 'invalid_request_error', 'A model call must send a JSON object.');
    }
    const model = route.fastModel && call.model === route.fastModel ? route.fastModel : route.model;
    call.model = model;
    if (route.api === 'openai' && path === '/chat/completions' && call.stream === true) {
      const options = call.stream_options && typeof call.stream_options === 'object' ? (call.stream_options as Record<string, unknown>) : {};
      call.stream_options = { ...options, include_usage: true };
    }
    return { body: Buffer.from(JSON.stringify(call)), model };
  }

  private forward(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    run: ProxyRun,
    target: URL,
    body: Buffer | undefined,
    model: string,
  ): Promise<void> {
    const host = target.hostname.replace(/^\[|\]$/g, '');
    if (!this.options.allowPrivateEndpoints && isIP(host) && isPrivateAddress(host)) {
      throw new ProxyError(403, 'permission_error', `${host} is on a private network. This server doesn't allow model endpoints on private networks.`);
    }
    // Plain answers, so the token counts can be read on the way through.
    const headers: Record<string, string> = { 'accept-encoding': 'identity' };
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = req.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    if (run.route.api === 'anthropic') {
      headers['anthropic-version'] ??= '2023-06-01';
      if (run.route.apiKey) headers['x-api-key'] = run.route.apiKey;
    } else if (run.route.apiKey) {
      headers.authorization = `Bearer ${run.route.apiKey}`;
    }
    if (body) headers['content-length'] = String(body.length);

    const client = target.protocol === 'https:' ? https : http;
    return new Promise((resolve) => {
      const reader = { usage: null as UsageReader | null, reported: false };
      const report = () => {
        if (reader.reported || !reader.usage) return;
        reader.reported = true;
        const usage = reader.usage.end();
        if (!usage) return;
        try {
          run.onUsage(usage, model);
        } catch (error) {
          this.options.log.warn(`Run ${run.runId}: could not count a model call: ${describeError(error)}`);
        }
      };
      const upstream = client.request(
        target,
        {
          method: req.method,
          headers,
          // Checked when connecting, so a name can't point somewhere else after the check.
          ...(this.options.allowPrivateEndpoints ? {} : { lookup: publicOnlyLookup }),
        },
        (answer) => {
          const out: Record<string, string | string[]> = {};
          for (const [name, value] of Object.entries(answer.headers)) {
            if (value !== undefined && !DROPPED_RESPONSE_HEADERS.has(name)) out[name] = value;
          }
          res.writeHead(answer.statusCode ?? 502, out);
          reader.usage = new UsageReader(answer.headers['content-type']);
          answer.on('data', (chunk: Buffer) => {
            reader.usage?.push(chunk);
            res.write(chunk);
          });
          answer.on('end', () => {
            report();
            res.end();
            resolve();
          });
          answer.on('error', () => {
            report();
            res.destroy();
            resolve();
          });
        },
      );
      upstream.setTimeout(IDLE_MS, () => upstream.destroy(new Error('The model sent nothing for 10 minutes.')));
      upstream.on('error', (error) => {
        report();
        const blocked = (error as NodeJS.ErrnoException).code === 'EPRIVATE';
        sendError(
          res,
          blocked
            ? new ProxyError(403, 'permission_error', `${target.hostname} is on a private network. This server doesn't allow model endpoints on private networks.`)
            : new ProxyError(502, 'api_error', `The model provider at ${target.host} could not be reached: ${describeError(error)}`),
        );
        resolve();
      });
      // The agent hung up (stopped, or out of budget): stop the call too. Tokens used so far still count.
      res.on('close', () => {
        if (!res.writableFinished) {
          report();
          upstream.destroy();
          resolve();
        }
      });
      upstream.end(body);
    });
  }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A DNS lookup that refuses names with any address on a private network (ALLOW_PRIVATE_MODEL_ENDPOINTS=false). */
function publicOnlyLookup(hostname: string, options: { all?: boolean; family?: number | string }, callback: LookupCallback): void {
  dnsLookup(hostname, { ...options, all: true } as never, (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => {
    if (error) return callback(error, []);
    const found = addresses.find((address) => isPrivateAddress(address.address));
    if (found || addresses.length === 0) {
      const blocked = Object.assign(new Error(`${hostname} is on a private network.`), { code: 'EPRIVATE' });
      return callback(blocked, []);
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
}
