// One streamed model call for an answer (contracts/search.md, "The model"): Anthropic's Messages
// API, or Chat Completions for every other provider (Google through its OpenAI-compatible
// endpoint), as the model proxy forwards them. Only text: no tools, no web, no images. The
// stream is read for its text and for the provider's counts. Framework-free.
import type { Prompt } from './prompt.js';

/** The most an answer may write. */
export const MAX_OUTPUT_TOKENS = 1024;

export type ModelApi = 'anthropic' | 'chat';

/** Where and how the call goes. The key is the workspace's, the deployment's, or a cloud token; never logged. */
export interface ModelTarget {
  api: ModelApi;
  provider: string;
  model: string;
  /** Anthropic: the root (`/v1/messages` is added). Chat Completions: the root of `/chat/completions`. */
  baseUrl: string;
  apiKey: string | null;
}

export interface ModelRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

const root = (url: string) => url.replace(/\/+$/, '');

/**
 * How a call's output is shaped, beyond the defaults: a temperature, and JSON in a schema, which
 * the provider enforces where it can (Anthropic's `output_config.format`, Chat Completions'
 * `response_format`). Search answers use neither; memory's extraction uses the schema.
 *
 * A temperature goes to Chat Completions only. Anthropic's current models refuse a request that
 * sets a sampling value other than the default (a 400), so the Messages body never carries one.
 */
export interface RequestOptions {
  temperature?: number;
  json?: { name: string; schema: Record<string, unknown> };
}

/**
 * Keywords Anthropic's structured outputs refuse (with a 400): numbers' and strings' bounds, and
 * array sizes beyond "at least one". They go from a schema sent there, as Anthropic's SDKs drop
 * them; the caller checks what comes back (memory's parser caps its candidates itself).
 */
const UNSUPPORTED_SCHEMA_KEYS = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'maxItems', 'uniqueItems']);
/** Keys whose values are named schemas, not keywords. */
const NAMED_SCHEMAS = new Set(['properties', '$defs', 'definitions']);

/** A JSON schema as Anthropic's structured outputs take it: the same, without the keywords they refuse. */
export function anthropicSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(anthropicSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(key) || (key === 'minItems' && typeof value === 'number' && value > 1)) continue;
    if (NAMED_SCHEMAS.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = Object.fromEntries(Object.entries(value).map(([name, named]) => [name, anthropicSchema(named)]));
    } else if (key === 'enum' || key === 'const' || key === 'required' || key === 'default' || key === 'examples') {
      out[key] = value;
    } else {
      out[key] = anthropicSchema(value);
    }
  }
  return out;
}

/** The HTTP request for a call: streamed, the model named, the output capped. */
export function modelRequest(target: ModelTarget, prompt: Prompt, maxTokens = MAX_OUTPUT_TOKENS, options: RequestOptions = {}): ModelRequest {
  const temperature = options.temperature === undefined ? {} : { temperature: options.temperature };
  if (target.api === 'anthropic') {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'text/event-stream', 'anthropic-version': '2023-06-01' };
    if (target.apiKey) headers['x-api-key'] = target.apiKey;
    // The base may already end in /v1 (a gateway's), as the Anthropic SDK takes either.
    const base = root(target.baseUrl);
    return {
      url: `${base.endsWith('/v1') ? base : `${base}/v1`}/messages`,
      headers,
      body: JSON.stringify({
        model: target.model,
        max_tokens: maxTokens,
        system: prompt.system,
        messages: prompt.messages,
        stream: true,
        ...(options.json ? { output_config: { format: { type: 'json_schema', schema: anthropicSchema(options.json.schema) } } } : {}),
      }),
    };
  }
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'text/event-stream' };
  if (target.apiKey) headers.authorization = `Bearer ${target.apiKey}`;
  // OpenAI's newer models take `max_completion_tokens` only; the others take `max_tokens`.
  const limit = target.provider === 'openai' ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens };
  return {
    url: `${root(target.baseUrl)}/chat/completions`,
    headers,
    body: JSON.stringify({
      model: target.model,
      messages: [{ role: 'system', content: prompt.system }, ...prompt.messages],
      stream: true,
      stream_options: { include_usage: true },
      ...limit,
      ...temperature,
      ...(options.json ? { response_format: { type: 'json_schema', json_schema: { name: options.json.name, schema: options.json.schema, strict: true } } } : {}),
    }),
  };
}

/** What the provider counted. `inputTokens` includes cached ones. */
export interface StreamCounts {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

/** What reading a chunk of the stream gave. */
export type StreamItem = { type: 'text'; text: string } | { type: 'error'; message: string };

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

/**
 * Reads a call's server-sent events as they come: the text, an error the provider sends inside
 * the stream, and its counts. `usage` is null until the stream has said them all: a stream cut
 * short has none, and is charged its worst case.
 */
export class ModelStreamReader {
  private buffer = '';
  private event = '';
  private data: string[] = [];
  private input: number | null = null;
  private cached = 0;
  private output: number | null = null;
  private ended = false;

  constructor(private readonly api: ModelApi) {}

  /** The counts, once the stream has given them; null before (or when it never does). */
  get usage(): StreamCounts | null {
    if (this.input === null || this.output === null) return null;
    return { inputTokens: this.input, outputTokens: this.output, cachedInputTokens: Math.min(this.cached, this.input) };
  }

  /** The provider said the stream is over (`message_stop`, `[DONE]`). */
  get done(): boolean {
    return this.ended;
  }

  push(chunk: string): StreamItem[] {
    this.buffer += chunk;
    const items: StreamItem[] = [];
    for (;;) {
      const newline = this.buffer.search(/\r\n|\r|\n/);
      if (newline === -1) break;
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + (this.buffer.startsWith('\r\n', newline) ? 2 : 1));
      if (line === '') {
        const data = this.data.join('\n');
        const event = this.event;
        this.event = '';
        this.data = [];
        if (data) items.push(...this.dispatch(event, data));
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') this.event = value;
      else if (field === 'data') this.data.push(value);
    }
    return items;
  }

  private dispatch(event: string, data: string): StreamItem[] {
    if (data === '[DONE]') {
      this.ended = true;
      return [];
    }
    let body: Record<string, any>;
    try {
      body = JSON.parse(data) as Record<string, any>;
    } catch {
      return [];
    }
    return this.api === 'anthropic' ? this.anthropic(event || String(body.type ?? ''), body) : this.chat(body);
  }

  private anthropic(event: string, body: Record<string, any>): StreamItem[] {
    switch (event) {
      case 'message_start': {
        const usage = body.message?.usage ?? {};
        const cached = num(usage.cache_read_input_tokens);
        this.cached = cached;
        this.input = num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + cached;
        return [];
      }
      case 'content_block_delta':
        return body.delta?.type === 'text_delta' && typeof body.delta.text === 'string' && body.delta.text ? [{ type: 'text', text: body.delta.text }] : [];
      case 'message_delta':
        // Cumulative: the last one counts.
        if (body.usage && typeof body.usage.output_tokens === 'number') this.output = num(body.usage.output_tokens);
        return [];
      case 'message_stop':
        this.ended = true;
        return [];
      case 'error':
        return [{ type: 'error', message: errorText(body) ?? 'The model stopped with an error.' }];
      default:
        return [];
    }
  }

  private chat(body: Record<string, any>): StreamItem[] {
    if (body.error) return [{ type: 'error', message: errorText(body) ?? 'The model stopped with an error.' }];
    const items: StreamItem[] = [];
    for (const choice of Array.isArray(body.choices) ? body.choices : []) {
      const text = choice?.delta?.content;
      if (typeof text === 'string' && text) items.push({ type: 'text', text });
    }
    if (body.usage && typeof body.usage === 'object') {
      const prompt = num(body.usage.prompt_tokens);
      // Gemini's `completion_tokens` may leave its thinking out; its total doesn't (as the model proxy reads it).
      const output = Math.max(num(body.usage.completion_tokens), num(body.usage.total_tokens) - prompt);
      this.input = prompt;
      this.output = output;
      this.cached = num(body.usage.prompt_tokens_details?.cached_tokens);
    }
    return items;
  }
}

/** The message in an error body: `{ error: { message } }`, `{ error: "…" }` or `{ message }`. */
export function errorText(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const value = body as { error?: { message?: unknown } | string; message?: unknown };
  const message = typeof value.error === 'object' && value.error ? value.error.message : (value.error ?? value.message);
  return typeof message === 'string' && message.trim() ? message.trim() : null;
}

/** The first line of a text, at most `max` characters. */
const firstLine = (text: string, max = 300) => {
  const line = text.split('\n')[0]!.trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/**
 * A refused call said plainly, with the provider named, never with a key. `body` is what the
 * provider answered, read as JSON when it is.
 */
export function describeRefusal(label: string, model: string, status: number, body: string): string {
  let message: string | null = null;
  try {
    message = errorText(JSON.parse(body));
  } catch {
    message = null;
  }
  if (status === 401 || status === 403) {
    return message ? `${label} refused the call: ${firstLine(message)}` : `${label} refused the key saved for this workspace. An owner or admin can check it in Settings.`;
  }
  if (message) return `The call to ${label} failed: ${firstLine(message)}`;
  if (status === 404) return `${label} doesn't know the model ${model}.`;
  if (status === 429) return `${label} is limiting requests for this key. Try again later.`;
  if (status >= 500) return `${label} had a problem (${status}). Try again later.`;
  return `The call to ${label} failed (${status}).`;
}
