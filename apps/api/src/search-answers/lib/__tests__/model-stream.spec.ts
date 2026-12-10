import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { describeRefusal, type ModelApi, modelRequest, ModelStreamReader, type StreamCounts } from '../model-stream.js';
import type { Prompt } from '../prompt.js';

interface UsageCase {
  name: string;
  api: string;
  /** Each event's data, or `[DONE]`. */
  events: unknown[];
  usage: StreamCounts | null;
  complete: boolean;
}

// The cases the model proxy crate's reader runs too (crates/otterflo-model-proxy/src/usage.rs): the
// runner and this API count a call's tokens alike. The API calls Anthropic's Messages API and Chat
// Completions only, so it runs their cases.
const cases = JSON.parse(readFileSync(new URL('../../../../../../packages/model-prices/cases.json', import.meta.url), 'utf8')) as { usage: UsageCase[] };

/** A case's events as a provider streams them: `event:` with the data's `type` when it has one, then `data:`. */
function streamOf(events: unknown[]): string {
  return events
    .map((event) => {
      const type = event && typeof event === 'object' ? (event as { type?: unknown }).type : undefined;
      const data = typeof event === 'string' ? event : JSON.stringify(event);
      return `${typeof type === 'string' ? `event: ${type}\n` : ''}data: ${data}\n\n`;
    })
    .join('');
}

const prompt: Prompt = { system: 'Answer from the sources.', messages: [{ role: 'user', content: 'Sources: …\n\nQuestion: When?' }] };

/** Feeds a stream in awkward pieces, as the network does. */
function read(reader: ModelStreamReader, stream: string): string {
  let text = '';
  for (let i = 0; i < stream.length; i += 7) {
    for (const item of reader.push(stream.slice(i, i + 7))) if (item.type === 'text') text += item.text;
  }
  return text;
}

describe('a call’s counts, as the shared cases say (packages/model-prices/cases.json)', () => {
  const ours = cases.usage.filter((one) => one.api === 'anthropic' || one.api === 'chat');

  it('has the cases of both APIs the API calls', () => {
    expect(ours.filter((one) => one.api === 'anthropic').length).toBeGreaterThanOrEqual(4);
    expect(ours.filter((one) => one.api === 'chat').length).toBeGreaterThanOrEqual(3);
  });

  it.each(ours.map((one) => [one.name, one] as const))('%s', (_, one) => {
    const reader = new ModelStreamReader(one.api as ModelApi);
    read(reader, streamOf(one.events));
    // Counts that aren't final count for nothing here: a call without them is charged its worst case.
    expect(reader.usage).toEqual(one.complete ? one.usage : null);
  });
});

describe('an answer’s model call', () => {
  it('asks Anthropic’s Messages API for a streamed, capped answer, with the key in its header', () => {
    const request = modelRequest({ api: 'anthropic', provider: 'anthropic', model: 'claude-haiku-5-5', baseUrl: 'https://api.anthropic.com/', apiKey: 'sk-test' }, prompt);
    expect(request.url).toBe('https://api.anthropic.com/v1/messages');
    expect(request.headers).toMatchObject({ 'x-api-key': 'sk-test', 'anthropic-version': '2023-06-01' });
    expect(JSON.parse(request.body)).toEqual({ model: 'claude-haiku-5-5', max_tokens: 1024, system: prompt.system, messages: prompt.messages, stream: true });
    // A gateway's base already ends in /v1.
    expect(modelRequest({ api: 'anthropic', provider: 'anthropic', model: 'm', baseUrl: 'https://cloud.example/models/anthropic/v1', apiKey: 't' }, prompt).url).toBe(
      'https://cloud.example/models/anthropic/v1/messages',
    );
  });

  it('asks Chat Completions for the others, with the usage in the last chunk', () => {
    const openai = modelRequest({ api: 'chat', provider: 'openai', model: 'gpt-6-luna', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' }, prompt);
    expect(openai.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(openai.headers.authorization).toBe('Bearer sk-test');
    const body = JSON.parse(openai.body);
    expect(body).toMatchObject({ model: 'gpt-6-luna', stream: true, stream_options: { include_usage: true }, max_completion_tokens: 1024 });
    expect(body.messages[0]).toEqual({ role: 'system', content: prompt.system });
    // A local server with no key.
    const local = modelRequest({ api: 'chat', provider: 'openai-compatible', model: 'llama', baseUrl: 'http://localhost:11434/v1', apiKey: null }, prompt);
    expect(local.headers.authorization).toBeUndefined();
    expect(JSON.parse(local.body).max_tokens).toBe(1024);
  });

  it('never sends Anthropic a temperature (its current models refuse one), and keeps it for Chat Completions', () => {
    const json = { name: 'memory_candidates', schema: { type: 'object', properties: {}, additionalProperties: false } };
    for (const model of ['claude-sonnet-5-5', 'claude-haiku-5-5']) {
      const anthropic = JSON.parse(
        modelRequest({ api: 'anthropic', provider: 'anthropic', model, baseUrl: 'https://api.anthropic.com', apiKey: 'sk-test' }, prompt, 2048, { temperature: 0, json }).body,
      );
      expect(anthropic).not.toHaveProperty('temperature');
      expect(anthropic).not.toHaveProperty('top_p');
      expect(anthropic).not.toHaveProperty('top_k');
      expect(anthropic.output_config).toEqual({ format: { type: 'json_schema', schema: json.schema } });
      expect(anthropic.max_tokens).toBe(2048);
    }
    const chat = JSON.parse(modelRequest({ api: 'chat', provider: 'openai-compatible', model: 'llama', baseUrl: 'http://localhost:11434/v1', apiKey: null }, prompt, 2048, { temperature: 0, json }).body);
    expect(chat.temperature).toBe(0);
    expect(chat.response_format).toEqual({ type: 'json_schema', json_schema: { name: json.name, schema: json.schema, strict: true } });
  });

  it('sends Anthropic a schema without the keywords its structured outputs refuse, and Chat Completions the schema as given', () => {
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['candidates'],
      properties: {
        candidates: {
          type: 'array',
          maxItems: 8,
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['text'],
            // Property names that look like keywords stay.
            properties: { text: { type: 'string', maxLength: 200 }, maximum: { type: 'integer', minimum: 0, maximum: 9 }, op: { type: 'string', enum: ['add', 'replace'] } },
          },
        },
        tags: { type: 'array', minItems: 2, uniqueItems: true, items: { type: 'string' } },
      },
    };
    const json = { name: 'memory_candidates', schema };
    const anthropic = JSON.parse(modelRequest({ api: 'anthropic', provider: 'anthropic', model: 'claude-sonnet-5-5', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-test' }, prompt, 2048, { json }).body);
    expect(anthropic.output_config.format.schema).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['candidates'],
      properties: {
        candidates: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['text'],
            properties: { text: { type: 'string' }, maximum: { type: 'integer' }, op: { type: 'string', enum: ['add', 'replace'] } },
          },
        },
        tags: { type: 'array', items: { type: 'string' } },
      },
    });
    // The caller's schema is left as it was.
    expect(schema.properties.candidates.maxItems).toBe(8);
    const chat = JSON.parse(modelRequest({ api: 'chat', provider: 'openai-compatible', model: 'llama', baseUrl: 'http://localhost:11434/v1', apiKey: null }, prompt, 2048, { json }).body);
    expect(chat.response_format.json_schema.schema).toEqual(schema);
  });

  it('reads Anthropic’s stream: text, then the counts', () => {
    const reader = new ModelStreamReader('anthropic');
    const stream = [
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1200,"cache_read_input_tokens":0,"output_tokens":1}}}\n\n',
      'event: ping\ndata: {"type":"ping"}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Launch day is "}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Dec 25 [1]."}}\r\n\r\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ].join('');
    expect(read(reader, stream)).toBe('Launch day is Dec 25 [1].');
    expect(reader.usage).toEqual({ inputTokens: 1200, outputTokens: 12, cachedInputTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, webSearches: 0 });
    expect(reader.done).toBe(true);
  });

  it('has no counts for a stream cut short, so it is charged its worst case', () => {
    const reader = new ModelStreamReader('anthropic');
    read(reader, 'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":1200}}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Launch"}}\n\n');
    expect(reader.usage).toBeNull();
  });

  it('reads Chat Completions: text, the counts with Gemini’s thinking, an error inside the stream', () => {
    const reader = new ModelStreamReader('chat');
    const stream = [
      'data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"Dec 25"}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"content":" [1]."},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":900,"completion_tokens":5,"total_tokens":950,"prompt_tokens_details":{"cached_tokens":100}}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    expect(read(reader, stream)).toBe('Dec 25 [1].');
    expect(reader.usage).toEqual({ inputTokens: 900, outputTokens: 50, cachedInputTokens: 100, cacheWriteTokens: 0, cacheWrite1hTokens: 0, webSearches: 0 });
    expect(reader.done).toBe(true);
    const failing = new ModelStreamReader('chat');
    expect(failing.push('data: {"error":{"message":"overloaded"}}\n\n')).toEqual([{ type: 'error', message: 'overloaded' }]);
  });

  it('says a refused call plainly, with the provider named and never a key', () => {
    expect(describeRefusal('Anthropic', 'claude-haiku-5-5', 401, '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')).toBe(
      'Anthropic refused the call: invalid x-api-key',
    );
    expect(describeRefusal('OpenAI', 'gpt-6-luna', 401, '')).toBe('OpenAI refused the key saved for this workspace. An owner or admin can check it in Settings.');
    expect(describeRefusal('Mistral', 'mistral-small-2603', 404, 'not json')).toBe("Mistral doesn't know the model mistral-small-2603.");
    expect(describeRefusal('Google', 'gemini-3.8-flash', 429, '')).toBe('Google is limiting requests for this key. Try again later.');
    expect(describeRefusal('Otterflo Cloud', 'claude-haiku-5-5', 403, '{"error":{"code":"plan_limit","message":"This month\'s allowance is used up.\\nMore."}}')).toBe(
      "Otterflo Cloud refused the call: This month's allowance is used up.",
    );
  });
});
