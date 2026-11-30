import { createAnthropic } from '@ai-sdk/anthropic';
import { OpenAICompatibleChatLanguageModel } from '@ai-sdk/openai-compatible';
import { describe, expect, it } from 'vitest';
import { modelFor } from '../model.js';
import { addCacheBreakpoints, withPromptCache } from '../prompt-cache.js';

type CallOptions = Parameters<typeof addCacheBreakpoints>[0];

const BREAKPOINT = { anthropic: { cacheControl: { type: 'ephemeral' } } };
const schema = { type: 'object', properties: { path: { type: 'string' } } } as const;

/** A second step of the tool loop: the system prompt, the chat, a tool call and its result. */
function stepOptions(): CallOptions {
  return {
    prompt: [
      { role: 'system', content: 'You are Otterflo.' },
      { role: 'user', content: [{ type: 'text', text: 'Tidy the launch notes.' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Reading.' },
          { type: 'tool-call', toolCallId: 'toolu_1', toolName: 'read_file', input: { path: '/Marketing/launch-notes.md' } },
        ],
      },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'toolu_1', toolName: 'read_file', output: { type: 'text', value: 'Launch notes.' } }] },
    ],
    tools: [
      { type: 'function', name: 'list_files', inputSchema: schema },
      { type: 'function', name: 'read_file', inputSchema: schema },
      { type: 'function', name: 'write_file', inputSchema: schema, providerOptions: { anthropic: { eagerInputStreaming: false } } },
    ],
  };
}

const marked = (items: object[]) =>
  items.map((item) => ('providerOptions' in item ? (item.providerOptions as typeof BREAKPOINT | undefined) : undefined)?.anthropic?.cacheControl?.type ?? null);

describe('prompt caching', () => {
  it('marks the system prompt, the last tool and the last message', () => {
    const options = stepOptions();
    const before = structuredClone(options);
    const cached = addCacheBreakpoints(options);
    expect(marked(cached.prompt)).toEqual(['ephemeral', null, null, 'ephemeral']);
    expect(marked(cached.tools!)).toEqual([null, null, 'ephemeral']);
    // Other provider options stay, and the call it was given is unchanged.
    expect(cached.tools![2]).toHaveProperty('providerOptions', { anthropic: { eagerInputStreaming: false, cacheControl: { type: 'ephemeral' } } });
    expect(options).toEqual(before);
  });

  it('marks the newest message on every step, and the last of several leading system messages', () => {
    const first = addCacheBreakpoints({ prompt: stepOptions().prompt.slice(0, 2) });
    expect(marked(first.prompt)).toEqual(['ephemeral', 'ephemeral']);
    expect(first.tools).toBeUndefined();
    const systems = addCacheBreakpoints({
      prompt: [{ role: 'system', content: 'One.' }, { role: 'system', content: 'Two.' }, ...stepOptions().prompt.slice(1, 2)],
    });
    expect(marked(systems.prompt)).toEqual([null, 'ephemeral', 'ephemeral']);
  });

  it('sends cache_control in three places on an Anthropic Messages call', async () => {
    const bodies: Array<Record<string, any>> = [];
    // Answers in place of the proxy: nothing leaves the test.
    const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const message = {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-test',
        content: [{ type: 'text', text: 'Done.' }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      };
      return new Response(JSON.stringify(message), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const model = withPromptCache(createAnthropic({ baseURL: 'http://models.test/v1', apiKey: 'test', fetch })('claude-test'));
    expect([model.provider, model.modelId]).toEqual(['anthropic.messages', 'claude-test']);
    await model.doGenerate(stepOptions());

    const body = bodies[0]!;
    expect(body.system).toEqual([{ type: 'text', text: 'You are Otterflo.', cache_control: { type: 'ephemeral' } }]);
    expect(body.tools.map((tool: { cache_control?: unknown }) => tool.cache_control ?? null)).toEqual([null, null, { type: 'ephemeral' }]);
    expect(body.messages.at(-1).content.at(-1)).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1', cache_control: { type: 'ephemeral' } });
    expect(JSON.stringify(body).match(/"cache_control"/g)).toHaveLength(3);
  });

  it('leaves Chat Completions models as the provider made them', () => {
    const run = { id: 'test-model', baseUrl: 'http://models.test/v1', apiKey: 'test', images: false };
    for (const provider of ['openai-compatible', 'openai', 'google', 'mistral']) {
      expect(modelFor({ ...run, provider, api: 'openai' })).toBeInstanceOf(OpenAICompatibleChatLanguageModel);
    }
  });
});
