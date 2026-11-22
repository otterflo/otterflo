// Token counts from model responses, as the model proxy forwards them: plain JSON, or server-sent
// events while they stream. It covers the Anthropic Messages API and the OpenAI-style APIs (Chat
// Completions and Responses), whose usage objects look like this:
// - Anthropic: { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens },
//   in `message_start` (input) and `message_delta` (output so far) while streaming.
// - OpenAI Chat Completions: { prompt_tokens, completion_tokens, prompt_tokens_details.cached_tokens },
//   in the last chunk while streaming (the proxy asks for it with stream_options.include_usage).
// - OpenAI Responses: { input_tokens, output_tokens, input_tokens_details.cached_tokens }, in
//   `response.completed` (or `incomplete`, `failed`) while streaming.
import type { StepUsage } from '../models/cost.js';

/** JSON bodies larger than this are passed on without being read for usage. */
const MAX_JSON_BYTES = 8 * 1024 * 1024;
/** One server-sent event line longer than this is skipped. */
const MAX_LINE_BYTES = 4 * 1024 * 1024;

const count = (value: unknown): number => (Number.isFinite(value) && (value as number) > 0 ? Math.floor(value as number) : 0);
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

interface Counts {
  input: number;
  output: number;
  cached: number;
}

/** The counts in one usage object, or null when it holds none. */
export function countsOf(usage: unknown): Counts | null {
  const u = object(usage);
  if (!u) return null;
  if ('prompt_tokens' in u || 'completion_tokens' in u) {
    // OpenAI Chat Completions: prompt_tokens includes cached ones; completion_tokens includes reasoning.
    return { input: count(u.prompt_tokens), output: count(u.completion_tokens), cached: count(object(u.prompt_tokens_details)?.cached_tokens) };
  }
  if ('cache_read_input_tokens' in u || 'cache_creation_input_tokens' in u) {
    // Anthropic: input_tokens leaves out cache reads and writes.
    const read = count(u.cache_read_input_tokens);
    return { input: count(u.input_tokens) + read + count(u.cache_creation_input_tokens), output: count(u.output_tokens), cached: read };
  }
  if ('input_tokens' in u || 'output_tokens' in u) {
    // OpenAI Responses (input_tokens includes cached ones), or Anthropic without cache fields.
    return { input: count(u.input_tokens), output: count(u.output_tokens), cached: count(object(u.input_tokens_details)?.cached_tokens) };
  }
  return null;
}

/** Reads a response as it passes through and says how many tokens it used. */
export class UsageReader {
  private readonly streaming: boolean;
  private json: Buffer[] = [];
  private jsonBytes = 0;
  private line = '';
  private skipLine = false;
  private counts: Counts | null = null;

  constructor(contentType: string | undefined) {
    this.streaming = (contentType ?? '').toLowerCase().includes('text/event-stream');
  }

  push(chunk: Buffer): void {
    if (!this.streaming) {
      this.jsonBytes += chunk.length;
      if (this.jsonBytes <= MAX_JSON_BYTES) this.json.push(chunk);
      else this.json = [];
      return;
    }
    let text = chunk.toString('utf8');
    while (text.length > 0) {
      const newline = text.indexOf('\n');
      if (newline < 0) {
        this.line += text;
        if (this.line.length > MAX_LINE_BYTES) {
          this.line = '';
          this.skipLine = true;
        }
        return;
      }
      const line = this.line + text.slice(0, newline);
      text = text.slice(newline + 1);
      this.line = '';
      if (this.skipLine) this.skipLine = false;
      else this.event(line);
    }
  }

  /** The call's usage, or undefined when the response carried none. */
  end(): StepUsage | undefined {
    if (!this.streaming && this.json.length > 0 && this.jsonBytes <= MAX_JSON_BYTES) {
      try {
        const body = object(JSON.parse(Buffer.concat(this.json).toString('utf8')));
        this.merge(countsOf(body?.usage) ?? countsOf(object(body?.response)?.usage));
      } catch {
        // Not JSON: no usage.
      }
    } else if (this.line && !this.skipLine) {
      this.event(this.line);
    }
    this.line = '';
    this.json = [];
    if (!this.counts) return undefined;
    return { inputTokens: this.counts.input, outputTokens: this.counts.output, cachedInputTokens: Math.min(this.counts.cached, this.counts.input) };
  }

  private event(line: string): void {
    const trimmed = line.replace(/\r$/, '');
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let parsed: Record<string, unknown> | null;
    try {
      parsed = object(JSON.parse(data));
    } catch {
      return;
    }
    if (!parsed) return;
    // Chat Completions chunks and Anthropic's message_delta carry `usage`; message_start has
    // `message.usage`; the Responses API has `response.usage`.
    this.merge(countsOf(parsed.usage));
    this.merge(countsOf(object(parsed.message)?.usage));
    this.merge(countsOf(object(parsed.response)?.usage));
  }

  /** Streams repeat counts as they grow (Anthropic's output so far), so the larger one wins. */
  private merge(found: Counts | null): void {
    if (!found) return;
    const current = this.counts ?? { input: 0, output: 0, cached: 0 };
    this.counts = {
      input: Math.max(current.input, found.input),
      output: Math.max(current.output, found.output),
      cached: Math.max(current.cached, found.cached),
    };
  }
}
