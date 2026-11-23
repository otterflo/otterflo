// The model proxy: how coding agents in sandboxes call models without ever holding a real key.
//
// Each run gets a random proxy token and a base URL (`open`). The agent sends its model calls
// here with the token as its API key. The proxy checks the token and the call, puts the run's
// model (or its fast model) in the call, injects the workspace's real key (or the development
// key) and forwards the call to the provider, streaming the answer back as it comes. It reads
// the token counts on the way through and adds them to the run's usage.
//
// The budget can't be overspent:
// - A run has at most MAX_IN_FLIGHT model calls going at once; more wait for a place.
// - Before a call goes out it reserves its worst case: its max_tokens (or
//   DEFAULT_MAX_OUTPUT_TOKENS when it names none) at the model's highest output price, plus its
//   input, estimated from its size. A call goes only while what the run spent plus what its calls
//   in flight reserved stays within the budget. When it doesn't, the call waits for the calls in
//   flight; with none left, it is refused and the run stops at its limit.
// - A successful call of a priced model whose final counts the proxy could not read (an answer it
//   can't parse, a stream cut short, an agent that hung up) counts at its worst case.
//
// The provider can't reach the internet for the sandbox: only the call fields, tools and content
// the proxy knows go through (calls.ts), and only the headers it needs.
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
import { CACHE_WRITE_1H, highestRates, WEB_SEARCH_DOLLARS } from '../models/prices.js';
import { type Allowance, anthropicBetas, anthropicVersion, CallRefused, checkCall, type Shape } from './calls.js';
import { type Reading, UsageReader } from './usage.js';

/** Where a run's model calls go. */
export interface ProxyRoute {
  /** The API the agent speaks: Anthropic Messages, or OpenAI-style (Chat Completions, Responses). */
  api: 'anthropic' | 'openai';
  /** The run's model provider, for prices: `anthropic`, `openai`, `mistral` or `openai-compatible`. */
  provider: string;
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

/** The run's spending, for reserving each call's worst case before it goes out. */
export interface ProxyBudget {
  /** What the run spent so far, in cents; null once a call's model had no price. */
  spentCents(): number | null;
  maxCents: number;
  /** Ends the run at its spending limit: its next call could pass it, with nothing else in flight. */
  stop(): void;
}

export interface ProxyRun {
  runId: string;
  route: ProxyRoute;
  /** Each finished call's tokens and the model that made them, for the run's usage and budget. */
  onUsage(usage: StepUsage, model: string): void;
  /** Why calls are refused now, such as a spent budget; null while they may go through. */
  refusal(): string | null;
  /** Without it, calls reserve nothing (the built-in agent's calls, which the worker counts itself). */
  budget?: ProxyBudget;
  /** The run may use the web (its webfetch rule is Allowed and the server allows the internet): the provider's web tools go through. */
  web?: boolean;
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

/** Model calls one run may have going at once. More wait for a place. */
export const MAX_IN_FLIGHT = 4;
/** The output a call that names no limit is reserved for. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 128_000;
/** A call's input tokens are reserved as its size in bytes divided by this. */
export const BYTES_PER_INPUT_TOKEN = 4;

interface Route {
  method: string;
  path: RegExp;
  /** The call's API, for calls with a body the proxy checks. */
  shape?: Shape;
  /** A call to the model, which costs tokens: it reserves its worst case and is counted. */
  modelCall: boolean;
}

/** Calls the proxy forwards, by API: method and path after the base URL. Everything else is refused. */
const ROUTES: Record<ProxyRoute['api'], Route[]> = {
  anthropic: [
    { method: 'POST', path: /^\/messages$/, shape: 'messages', modelCall: true },
    { method: 'POST', path: /^\/messages\/count_tokens$/, shape: 'messages', modelCall: false },
    { method: 'GET', path: /^\/models(\/[A-Za-z0-9._:-]+)?$/, modelCall: false },
  ],
  openai: [
    { method: 'POST', path: /^\/chat\/completions$/, shape: 'chat', modelCall: true },
    { method: 'POST', path: /^\/responses$/, shape: 'responses', modelCall: true },
    { method: 'POST', path: /^\/responses\/compact$/, shape: 'responses', modelCall: true },
    { method: 'GET', path: /^\/responses\/[A-Za-z0-9_-]+$/, modelCall: false },
    { method: 'POST', path: /^\/responses\/[A-Za-z0-9_-]+\/cancel$/, modelCall: false },
    { method: 'GET', path: /^\/models(\/[A-Za-z0-9._:/-]+)?$/, modelCall: false },
  ],
};

/** Request headers passed on to the provider as they are. The agent's own key and cookies never are. */
const FORWARDED_REQUEST_HEADERS = ['content-type', 'accept', 'user-agent'];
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

/** A run's token, and its calls in flight. */
interface Entry {
  run: ProxyRun;
  calls: number;
  reservedCents: number;
  /** Calls waiting for a place or for room in the budget. */
  waiters: Set<() => void>;
  closed: boolean;
  /**
   * The Responses answers the run streamed through the proxy, by id: what a call that continues
   * one is billed as input (its input and output). And their output items, by id: what a call
   * that refers to one may be billed (its response's output, at most).
   */
  stored: Map<string, number>;
  items: Map<string, number>;
}

/** A model call as it goes out. */
interface Outgoing {
  body: Buffer | undefined;
  model: string;
  /** Per choice; null when the call names no limit. */
  maxOutputTokens: number | null;
  choices: number;
  webInputTokens: number;
  webSearches: number;
  /** Input the provider bills from a stored response or items the call refers to. */
  storedInputTokens: number;
  shape?: Shape;
}

/** A model call in flight: its place among the run's calls, and what it reserved. */
interface Ticket {
  reservedCents: number;
  /** Its worst case, and whether that has a price. */
  worst: StepUsage;
  priced: boolean;
  /** It went to the provider, so it may have cost something. */
  sent: boolean;
  done: boolean;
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

const money = (cents: number) => `$${(Math.max(0, cents) / 100).toFixed(2)}`;

/**
 * A call's worst case: its estimated input (and what web tools may add to it), all the output it
 * may write, and every web search it may run, at the model's highest rates. Input is reserved as
 * if it were all written to Anthropic's prompt cache for an hour, its dearest price. Null cents:
 * the model has no price, so nothing is reserved.
 */
export function worstCase(
  route: ProxyRoute,
  call: Pick<Outgoing, 'body' | 'model' | 'maxOutputTokens' | 'webInputTokens' | 'webSearches'> & Partial<Pick<Outgoing, 'choices' | 'storedInputTokens'>>,
): { usage: StepUsage; cents: number | null } {
  const input = Math.ceil((call.body?.length ?? 0) / BYTES_PER_INPUT_TOKEN) + call.webInputTokens + (call.storedInputTokens ?? 0);
  // Every choice may write the most a call may write.
  const output = (call.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS) * (call.choices ?? 1);
  const usage: StepUsage = { inputTokens: input, outputTokens: output, ...(call.webSearches > 0 ? { webSearches: call.webSearches } : {}) };
  const rates = highestRates(route.provider, call.model);
  const searchPrice = call.webSearches > 0 ? WEB_SEARCH_DOLLARS[route.provider] : 0;
  if (!rates || searchPrice === undefined) return { usage, cents: null };
  const write = route.api === 'anthropic' ? CACHE_WRITE_1H : 1;
  const cents = ((input * rates.input * write + output * rates.output) / 1_000_000 + call.webSearches * searchPrice) * 100;
  return { usage, cents };
}

/**
 * What a finished model call counts as. A successful call of a priced model without its final
 * counts counts at its worst case, with the input it reported, if any. A provider error counts
 * what it reported, usually nothing.
 */
export function charge(status: number, reading: Reading, ticket: Pick<Ticket, 'worst' | 'priced'>): StepUsage | undefined {
  const ok = status >= 200 && status < 300;
  if (reading.complete || !ok || !ticket.priced) return reading.usage;
  const seen = reading.usage ?? {};
  const input = seen.inputTokens && seen.inputTokens > 0 ? seen.inputTokens : (ticket.worst.inputTokens ?? 0);
  return {
    ...seen,
    inputTokens: input,
    outputTokens: Math.max(ticket.worst.outputTokens ?? 0, seen.outputTokens ?? 0),
    ...(ticket.worst.webSearches || seen.webSearches ? { webSearches: Math.max(ticket.worst.webSearches ?? 0, seen.webSearches ?? 0) } : {}),
  };
}

export class ModelProxy {
  private readonly runs = new Map<string, Entry>();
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
    for (const entry of this.runs.values()) this.end(entry);
    this.runs.clear();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Where the proxy listens, for tests and the worker's own calls. */
  get localUrl(): string {
    const address = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  /**
   * Lets a run call models through the proxy. Returns its token, which the agent sends as its
   * API key, and the base URL to send calls to: the root for Anthropic (the agent adds /v1),
   * and the root with /v1 for OpenAI-style APIs.
   */
  open(run: ProxyRun, base: string = this.options.publicUrl ?? this.localUrl): { token: string; baseUrl: string } {
    const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    this.runs.set(token, { run, calls: 0, reservedCents: 0, waiters: new Set(), closed: false, stored: new Map(), items: new Map() });
    const root = base.replace(/\/+$/, '');
    return { token, baseUrl: run.route.api === 'anthropic' ? root : `${root}/v1` };
  }

  /** Ends a run's token. Calls with it are refused from now on. */
  close(token: string): void {
    const entry = this.runs.get(token);
    if (entry) this.end(entry);
    this.runs.delete(token);
  }

  private end(entry: Entry): void {
    entry.closed = true;
    for (const wake of [...entry.waiters]) wake();
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const token = tokenOf(req);
    const entry = token ? this.runs.get(token) : undefined;
    if (!entry) throw new ProxyError(401, 'authentication_error', 'This model token is not valid, or its run has ended.');
    const { run } = entry;

    const url = new URL(req.url ?? '/', 'http://proxy');
    // Agents add /v1 or not depending on their convention; both reach the same call.
    const path = url.pathname.replace(/^(\/v1)+(?=\/|$)/, '') || '/';
    const method = req.method ?? 'GET';
    const route = ROUTES[run.route.api].find((item) => item.method === method && item.path.test(path));
    if (!route) throw new ProxyError(404, 'not_found_error', `Otterflo's model proxy does not forward ${method} ${path}.`);

    const refusal = run.refusal();
    if (refusal) throw new ProxyError(403, 'permission_error', refusal);

    const allowance: Allowance = { web: run.web === true, pricedSearch: WEB_SEARCH_DOLLARS[run.route.provider] !== undefined };
    let call: Outgoing = { body: undefined, model: run.route.model, maxOutputTokens: null, choices: 1, webInputTokens: 0, webSearches: 0, storedInputTokens: 0 };
    if (route.shape) call = this.rewrite(await readBody(req), run.route, path, route.shape, allowance, entry);

    const target = new URL(`${run.route.baseUrl.replace(/\/+$/, '')}${run.route.api === 'anthropic' ? '/v1' : ''}${path}${url.search}`);
    const host = target.hostname.replace(/^\[|\]$/g, '');
    if (!this.options.allowPrivateEndpoints && isIP(host) && isPrivateAddress(host)) {
      throw new ProxyError(403, 'permission_error', `${host} is on a private network. This server doesn't allow model endpoints on private networks.`);
    }
    // Model calls wait for a place and room in the budget; others go straight through.
    const ticket = route.modelCall ? await this.admit(entry, worstCase(run.route, call), res) : null;
    await this.forward(req, res, entry, target, call, ticket, allowance);
  }

  /**
   * Checks the call (calls.ts), then puts the run's model in it, or its fast model for a call
   * that asks for it; OpenAI-style streams also report their usage at the end.
   */
  private rewrite(raw: Buffer, route: ProxyRoute, path: string, shape: Shape, allowance: Allowance, entry: Entry): Outgoing {
    if (raw.length === 0) return { body: raw, model: route.model, maxOutputTokens: null, choices: 1, webInputTokens: 0, webSearches: 0, storedInputTokens: 0, shape };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8')) as unknown;
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ProxyError(400, 'invalid_request_error', 'A model call must send a JSON object.');
    let checked;
    try {
      checked = checkCall(shape, parsed as Record<string, unknown>, allowance);
    } catch (error) {
      if (error instanceof CallRefused) throw new ProxyError(400, 'invalid_request_error', error.message);
      throw error;
    }
    const { call } = checked;
    const model = route.fastModel && call.model === route.fastModel ? route.fastModel : route.model;
    call.model = model;
    if (route.api === 'openai' && path === '/chat/completions' && call.stream === true) {
      const options = call.stream_options && typeof call.stream_options === 'object' ? (call.stream_options as Record<string, unknown>) : {};
      call.stream_options = { ...options, include_usage: true };
    }
    return {
      body: Buffer.from(JSON.stringify(call)),
      model,
      maxOutputTokens: checked.maxOutputTokens,
      choices: checked.choices,
      webInputTokens: checked.webInputTokens,
      webSearches: checked.webSearches,
      storedInputTokens: this.storedInput(entry, checked.references),
      shape,
    };
  }

  /**
   * What a call that continues a stored response, or refers to stored items, is billed as input
   * on top of what it sends. Only answers this run streamed through the proxy can be referred to:
   * the proxy knows what they hold. Others are refused.
   */
  private storedInput(entry: Entry, references: { response: string | null; items: string[] }): number {
    const unknown = (what: string) =>
      new ProxyError(400, 'invalid_request_error', `This call refers to ${what} the run didn't stream through Otterflo's model proxy, so what it costs can't be counted. Send the conversation in the call instead.`);
    let tokens = 0;
    if (references.response !== null) {
      const context = entry.stored.get(references.response);
      if (context === undefined) throw unknown(`the stored response ${references.response}`);
      tokens += context;
    }
    for (const id of new Set(references.items)) {
      const size = entry.items.get(id);
      if (size === undefined) throw unknown(`the stored item ${id}`);
      tokens += size;
    }
    return tokens;
  }

  /** Waits for a place among the run's calls and for room in its budget, then reserves. */
  private async admit(entry: Entry, worst: { usage: StepUsage; cents: number | null }, res: http.ServerResponse): Promise<Ticket> {
    for (;;) {
      if (entry.closed) throw new ProxyError(401, 'authentication_error', 'This model token is not valid, or its run has ended.');
      const refusal = entry.run.refusal();
      if (refusal) throw new ProxyError(403, 'permission_error', refusal);
      if (entry.calls < MAX_IN_FLIGHT) {
        const budget = entry.run.budget;
        const spent = budget?.spentCents() ?? null;
        const ticket = (reservedCents: number): Ticket => {
          entry.calls++;
          entry.reservedCents += reservedCents;
          return { reservedCents, worst: worst.usage, priced: worst.cents !== null, sent: false, done: false };
        };
        if (!budget || spent === null || worst.cents === null) return ticket(0);
        if (spent + entry.reservedCents + worst.cents <= budget.maxCents) return ticket(worst.cents);
        if (entry.calls === 0) {
          budget.stop();
          throw new ProxyError(
            403,
            'permission_error',
            `This model call could cost up to ${money(worst.cents)}, more than the ${money(budget.maxCents - spent)} left of the run's spending limit of ${money(budget.maxCents)}, so Otterflo stopped the run.`,
          );
        }
        // The calls in flight may settle for less than they reserved.
      }
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          entry.waiters.delete(wake);
          res.off('close', hungUp);
          resolve();
        };
        const hungUp = () => {
          entry.waiters.delete(wake);
          reject(new ProxyError(499, 'api_error', 'The agent hung up.'));
        };
        entry.waiters.add(wake);
        res.once('close', hungUp);
      });
    }
  }

  /** Counts a call once (before its reservation goes), then gives its place and reservation back. */
  private settle(entry: Entry, ticket: Ticket | null, usage: StepUsage | undefined, model: string): void {
    if (ticket?.done) return;
    if (ticket) ticket.done = true;
    if (usage) {
      try {
        entry.run.onUsage(usage, model);
      } catch (error) {
        this.options.log.warn(`Run ${entry.run.runId}: could not count a model call: ${describeError(error)}`);
      }
    }
    if (!ticket) return;
    entry.calls = Math.max(0, entry.calls - 1);
    entry.reservedCents = entry.calls === 0 ? 0 : Math.max(0, entry.reservedCents - ticket.reservedCents);
    for (const wake of [...entry.waiters]) wake();
  }

  private forward(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    entry: Entry,
    target: URL,
    call: Outgoing,
    ticket: Ticket | null,
    allowance: Allowance,
  ): Promise<void> {
    const { run } = entry;
    // Plain answers, so the token counts can be read on the way through.
    const headers: Record<string, string> = { 'accept-encoding': 'identity' };
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = req.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    if (run.route.api === 'anthropic') {
      const version = req.headers['anthropic-version'];
      headers['anthropic-version'] = anthropicVersion(typeof version === 'string' ? version : undefined);
      const asked = [req.headers['anthropic-beta']].flat().filter((value): value is string => typeof value === 'string').join(',');
      const betas = asked ? anthropicBetas(asked, allowance) : null;
      if (betas) headers['anthropic-beta'] = betas;
      if (run.route.apiKey) headers['x-api-key'] = run.route.apiKey;
    } else if (run.route.apiKey) {
      headers.authorization = `Bearer ${run.route.apiKey}`;
    }
    if (call.body) headers['content-length'] = String(call.body.length);

    const client = target.protocol === 'https:' ? https : http;
    return new Promise((resolve) => {
      const reader = { usage: null as UsageReader | null, status: 0 };
      // Counts the call once: at its end, when it breaks off, or when the agent hangs up.
      const finish = () => {
        // Only model calls count: a stored response or the model list costs nothing.
        if (!ticket || ticket.done) return;
        const reading: Reading = reader.usage?.end() ?? { complete: false };
        reader.usage = null;
        // Before any answer, a call that reached the provider counts at its worst case.
        const usage = reader.status ? charge(reader.status, reading, ticket) : ticket.sent && ticket.priced ? ticket.worst : undefined;
        if (reader.status >= 200 && reader.status < 300 && !reading.complete && ticket.priced) {
          this.options.log.warn(`Run ${run.runId}: a model call ended without its usage, so it counts at its worst case`);
        }
        // A response a later call may continue: it bills its input and output again then.
        if (call.shape === 'responses' && reading.complete && reading.stored && reading.usage) {
          const output = reading.usage.outputTokens ?? 0;
          entry.stored.set(reading.stored.id, (reading.usage.inputTokens ?? 0) + output);
          for (const item of reading.stored.items) entry.items.set(item, output);
        }
        this.settle(entry, ticket, usage, call.model);
      };
      const upstream = client.request(
        target,
        {
          method: req.method,
          headers,
          // Checked when connecting, so a name can't point somewhere else after the check. No
          // redirect is ever followed: Node's http client doesn't.
          ...(this.options.allowPrivateEndpoints ? {} : { lookup: publicOnlyLookup }),
        },
        (answer) => {
          const out: Record<string, string | string[]> = {};
          for (const [name, value] of Object.entries(answer.headers)) {
            if (value !== undefined && !DROPPED_RESPONSE_HEADERS.has(name)) out[name] = value;
          }
          reader.status = answer.statusCode ?? 502;
          res.writeHead(reader.status, out);
          reader.usage = new UsageReader(answer.headers['content-type']);
          answer.on('data', (chunk: Buffer) => {
            reader.usage?.push(chunk);
            res.write(chunk);
          });
          answer.on('end', () => {
            finish();
            res.end();
            resolve();
          });
          answer.on('error', () => {
            finish();
            res.destroy();
            resolve();
          });
        },
      );
      upstream.setTimeout(IDLE_MS, () => upstream.destroy(new Error('The model sent nothing for 10 minutes.')));
      // Once connected, the call may reach the provider and cost something. A refused connection costs nothing.
      upstream.on('socket', (socket) => {
        const sent = () => {
          if (ticket) ticket.sent = true;
        };
        if (socket.connecting) socket.once('connect', sent);
        else sent();
      });
      upstream.on('error', (error) => {
        finish();
        const blocked = (error as NodeJS.ErrnoException).code === 'EPRIVATE';
        sendError(
          res,
          blocked
            ? new ProxyError(403, 'permission_error', `${target.hostname} is on a private network. This server doesn't allow model endpoints on private networks.`)
            : new ProxyError(502, 'api_error', `The model provider at ${target.host} could not be reached: ${describeError(error)}`),
        );
        resolve();
      });
      // The agent hung up (stopped, or out of budget): stop the call too. It counts as it stands.
      res.on('close', () => {
        if (!res.writableFinished) {
          finish();
          upstream.destroy();
          resolve();
        }
      });
      upstream.end(call.body);
    });
  }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A DNS lookup that refuses names with any address on a private network (ALLOW_PRIVATE_MODEL_ENDPOINTS=false). */
export function publicOnlyLookup(hostname: string, options: { all?: boolean; family?: number | string }, callback: LookupCallback): void {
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
