// Token counts from model responses, as the model proxy forwards them: plain JSON of any size,
// or server-sent events while they stream. It covers the Anthropic Messages API and the
// OpenAI-style APIs (Chat Completions and Responses), whose usage objects look like this:
// - Anthropic: { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens,
//   cache_creation: { ephemeral_5m_input_tokens, ephemeral_1h_input_tokens },
//   server_tool_use: { web_search_requests } }, in `message_start` (input, not final) and
//   `message_delta` (final) while streaming.
// - OpenAI Chat Completions: { prompt_tokens, completion_tokens, prompt_tokens_details.cached_tokens },
//   in the last chunk while streaming (the proxy asks for it with stream_options.include_usage).
// - OpenAI Responses: { input_tokens, output_tokens, input_tokens_details.cached_tokens }, in
//   `response.completed` (or `incomplete`, `failed`) while streaming.
// The reader also says whether it saw a call's final counts, so the proxy can count a call whose
// counts it could not read at its worst case instead of letting it through uncounted.
import type { StepUsage } from '../models/cost.js';

/** One server-sent event line longer than this is skipped. */
const MAX_LINE_BYTES = 4 * 1024 * 1024;
/** A usage object larger than this is not a usage object. */
const MAX_CAPTURE_BYTES = 64 * 1024;
/** Keys longer than this are not the keys the scanner looks for. */
const MAX_KEY_BYTES = 32;

const count = (value: unknown): number => (Number.isFinite(value) && (value as number) > 0 ? Math.floor(value as number) : 0);
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

interface Counts {
  input: number;
  output: number;
  cached: number;
  writes: number;
  longWrites: number;
  searches: number;
}

/** The counts in one usage object, or null when it holds none. */
export function countsOf(usage: unknown): Counts | null {
  const u = object(usage);
  if (!u) return null;
  // Anthropic's web searches, priced per search.
  const searches = count(object(u.server_tool_use)?.web_search_requests);
  if ('prompt_tokens' in u || 'completion_tokens' in u) {
    // OpenAI Chat Completions: prompt_tokens includes cached ones; completion_tokens includes reasoning.
    return { input: count(u.prompt_tokens), output: count(u.completion_tokens), cached: count(object(u.prompt_tokens_details)?.cached_tokens), writes: 0, longWrites: 0, searches: 0 };
  }
  if ('cache_read_input_tokens' in u || 'cache_creation_input_tokens' in u) {
    // Anthropic: input_tokens leaves out cache reads and writes. Writes for an hour cost more;
    // without the split, every write counts as one.
    const read = count(u.cache_read_input_tokens);
    const writes = count(u.cache_creation_input_tokens);
    const split = object(u.cache_creation);
    const longWrites = split ? Math.min(count(split.ephemeral_1h_input_tokens), writes) : writes;
    return { input: count(u.input_tokens) + read + writes, output: count(u.output_tokens), cached: read, writes, longWrites, searches };
  }
  if ('input_tokens' in u || 'output_tokens' in u || searches > 0) {
    // OpenAI Responses (input_tokens includes cached ones), or Anthropic without cache fields.
    return { input: count(u.input_tokens), output: count(u.output_tokens), cached: count(object(u.input_tokens_details)?.cached_tokens), writes: 0, longWrites: 0, searches };
  }
  return null;
}

/** Streams repeat counts as they grow (Anthropic's output so far), so the larger one wins. */
function larger(a: Counts | null, b: Counts | null): Counts | null {
  if (!a || !b) return a ?? b;
  return {
    input: Math.max(a.input, b.input),
    output: Math.max(a.output, b.output),
    cached: Math.max(a.cached, b.cached),
    writes: Math.max(a.writes, b.writes),
    longWrites: Math.max(a.longWrites, b.longWrites),
    searches: Math.max(a.searches, b.searches),
  };
}

/** What a response said about its tokens. */
export interface Reading {
  /** The counts seen, final or not. */
  usage?: StepUsage;
  /** It carried the call's final counts. A stream cut short, or an answer whose usage could not be read, did not. */
  complete: boolean;
  /** A streamed Responses answer: the response's id and its output items' ids, which a later call may refer to. */
  stored?: { id: string; items: string[] };
}

/** Reads a response as it passes through and says how many tokens it used. */
export class UsageReader {
  private readonly streaming: boolean;
  private readonly scanner = new JsonScanner();
  private line: Buffer[] = [];
  private lineBytes = 0;
  private skipLine = false;
  /** Anthropic's `message_start`: the input, and the output so far. */
  private partial: Counts | null = null;
  /** Counts that are final: Chat Completions' last chunk, Anthropic's `message_delta`, a Responses answer. */
  private last: Counts | null = null;
  private stored: { id: string; items: string[] } | null = null;

  constructor(contentType: string | undefined) {
    this.streaming = (contentType ?? '').toLowerCase().includes('text/event-stream');
  }

  push(chunk: Buffer): void {
    if (!this.streaming) {
      this.scanner.push(chunk);
      return;
    }
    let start = 0;
    for (let newline = chunk.indexOf(0x0a); newline !== -1; newline = chunk.indexOf(0x0a, start)) {
      const piece = chunk.subarray(start, newline);
      start = newline + 1;
      if (this.skipLine || this.lineBytes + piece.length > MAX_LINE_BYTES) {
        this.skipLine = false;
      } else {
        this.event(Buffer.concat([...this.line, piece]).toString('utf8'));
      }
      this.line = [];
      this.lineBytes = 0;
    }
    if (start < chunk.length && !this.skipLine) {
      this.lineBytes += chunk.length - start;
      if (this.lineBytes > MAX_LINE_BYTES) {
        this.line = [];
        this.lineBytes = 0;
        this.skipLine = true;
      } else {
        this.line.push(chunk.subarray(start));
      }
    }
  }

  /** The call's usage once the response has ended (or was cut off). */
  end(): Reading {
    if (!this.streaming) {
      this.last = larger(this.last, countsOf(parse(this.scanner.top)) ?? countsOf(parse(this.scanner.nested)));
    } else if (this.line.length > 0 && !this.skipLine) {
      this.event(Buffer.concat(this.line).toString('utf8'));
    }
    this.line = [];
    const counts = larger(this.partial, this.last);
    if (!counts) return { complete: false };
    const stored = this.stored ? { stored: this.stored } : {};
    const cached = Math.min(counts.cached, counts.input);
    const writes = Math.min(counts.writes, counts.input - cached);
    return {
      usage: {
        inputTokens: counts.input,
        outputTokens: counts.output,
        cachedInputTokens: cached,
        ...(writes > 0 ? { cacheWriteTokens: writes, cacheWrite1hTokens: Math.min(counts.longWrites, writes) } : {}),
        ...(counts.searches > 0 ? { webSearches: counts.searches } : {}),
      },
      complete: this.last !== null,
      ...stored,
    };
  }

  private event(line: string): void {
    const trimmed = line.replace(/\r$/, '');
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const parsed = object(parse(data));
    if (!parsed) return;
    // Chat Completions' last chunk and Anthropic's message_delta carry the final `usage`; the
    // Responses API's last events carry `response.usage`. Anthropic's message_start has
    // `message.usage`: the input, and the output only so far.
    this.last = larger(this.last, countsOf(parsed.usage));
    const response = object(parsed.response);
    this.last = larger(this.last, countsOf(response?.usage));
    this.partial = larger(this.partial, countsOf(object(parsed.message)?.usage));
    // The response a later call may continue (`previous_response_id`) or refer into (`item_reference`).
    if (response && typeof response.id === 'string' && countsOf(response.usage)) {
      const output = Array.isArray(response.output) ? response.output : [];
      this.stored = { id: response.id, items: output.map((item) => object(item)?.id).filter((id): id is string => typeof id === 'string') };
    }
  }
}

function parse(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

type Container = { kind: 'object'; key: string | null; expectKey: boolean } | { kind: 'array' };

/**
 * Finds the top-level `usage` object and `response.usage` in a JSON answer of any size as it
 * streams by, and keeps only their bytes. Strings are skipped quickly; a model's answer is
 * mostly text.
 */
class JsonScanner {
  /** Open containers, outermost first. */
  private readonly stack: Container[] = [];
  private inString = false;
  private escape = false;
  private inKey = false;
  private key: number[] = [];
  private keyTooLong = false;
  /** The usage object being read: its bytes, and how deep it started. */
  private capture: { depth: number; bytes: number[]; target: 'top' | 'nested' } | null = null;
  top: string | null = null;
  nested: string | null = null;

  push(chunk: Buffer): void {
    for (let i = 0; i < chunk.length; i++) {
      // Plain string content, outside a key and a capture: jump to the next quote or backslash.
      if (this.inString && !this.escape && !this.inKey && !this.capture) {
        const quote = chunk.indexOf(0x22, i);
        const slash = chunk.indexOf(0x5c, i);
        const next = quote === -1 ? slash : slash === -1 ? quote : Math.min(quote, slash);
        if (next === -1) return;
        i = next;
      }
      const byte = chunk[i]!;
      if (this.capture) {
        if (this.capture.bytes.length < MAX_CAPTURE_BYTES) this.capture.bytes.push(byte);
        else this.capture = null;
      }
      if (this.inString) {
        if (this.escape) this.escape = false;
        else if (byte === 0x5c) this.escape = true;
        else if (byte === 0x22) {
          this.inString = false;
          if (this.inKey) {
            this.inKey = false;
            const top = this.stack.at(-1);
            if (top?.kind === 'object') {
              top.key = this.keyTooLong ? null : Buffer.from(this.key).toString('utf8');
              top.expectKey = false;
            }
          }
        } else if (this.inKey) {
          if (this.key.length < MAX_KEY_BYTES) this.key.push(byte);
          else this.keyTooLong = true;
        }
        continue;
      }
      switch (byte) {
        case 0x22: {
          this.inString = true;
          const top = this.stack.at(-1);
          if (top?.kind === 'object' && top.expectKey) {
            this.inKey = true;
            this.key = [];
            this.keyTooLong = false;
          }
          break;
        }
        case 0x7b: {
          const target = this.target();
          this.stack.push({ kind: 'object', key: null, expectKey: true });
          if (target && !this.capture) this.capture = { depth: this.stack.length, bytes: [byte], target };
          break;
        }
        case 0x5b:
          this.stack.push({ kind: 'array' });
          break;
        case 0x7d:
        case 0x5d:
          this.stack.pop();
          if (this.capture && this.stack.length < this.capture.depth) {
            const text = Buffer.from(this.capture.bytes).toString('utf8');
            if (this.capture.target === 'top') this.top = text;
            else this.nested = text;
            this.capture = null;
          }
          break;
        case 0x2c: {
          const top = this.stack.at(-1);
          if (top?.kind === 'object') {
            top.expectKey = true;
            top.key = null;
          }
          break;
        }
      }
    }
  }

  /** Whether an object that opens now is `usage` at the top, or `usage` in `response`. */
  private target(): 'top' | 'nested' | null {
    const [outer, inner] = this.stack;
    if (this.stack.length === 1 && outer?.kind === 'object' && outer.key === 'usage') return 'top';
    if (this.stack.length === 2 && outer?.kind === 'object' && outer.key === 'response' && inner?.kind === 'object' && inner.key === 'usage') return 'nested';
    return null;
  }
}
