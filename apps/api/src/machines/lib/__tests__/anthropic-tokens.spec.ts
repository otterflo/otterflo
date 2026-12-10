import { describe, expect, it } from 'vitest';
import {
  holdsAnthropicToken,
  machineIdOf,
  machineTokenRefusal,
  maskAnthropicTokens,
  maskAnthropicTokensIn,
  onMachine,
  TOKEN_MASK,
  TOKEN_REFUSED,
  valueHoldsAnthropicToken,
} from '../anthropic-tokens.js';

const TOKEN = `sk-ant-oat01-${'x'.repeat(40)}`;

describe('token-shaped text', () => {
  it('is sk-ant- with a token character after it, as the runner reads it', () => {
    expect(holdsAnthropicToken(`key: ${TOKEN}\n`)).toBe(true);
    expect(holdsAnthropicToken('sk-ant-')).toBe(false);
    expect(holdsAnthropicToken('ask-ant- is not one, nor sk-ant- alone')).toBe(false);
    expect(holdsAnthropicToken('nothing here')).toBe(false);
  });

  it('is masked whole, wherever it is', () => {
    expect(maskAnthropicTokens(`a ${TOKEN} b ${TOKEN}.`)).toBe(`a ${TOKEN_MASK} b ${TOKEN_MASK}.`);
    expect(maskAnthropicTokens('sk-ant- alone')).toBe('sk-ant- alone');
    expect(maskAnthropicTokensIn({ content: [{ type: 'text', text: `found ${TOKEN}` }], count: 1 })).toEqual({ content: [{ type: 'text', text: `found ${TOKEN_MASK}` }], count: 1 });
  });

  it("is found in a call's arguments, however deep", () => {
    expect(valueHoldsAnthropicToken({ path: '/Notes/a.md', content: `x ${TOKEN}` })).toBe(true);
    expect(valueHoldsAnthropicToken({ posts: [{ text: ['ok', TOKEN] }] })).toBe(true);
    expect(valueHoldsAnthropicToken({ path: '/Notes/a.md', content: 'fine', n: 3 })).toBe(false);
  });
});

describe('a run on a machine', () => {
  it('is one whose sandbox is a machine', () => {
    const machineId = '6f1c3d20-0000-4000-8000-0000000000aa';
    expect(onMachine({ sandbox: { kind: 'machine', machineId } })).toBe(true);
    expect(onMachine({ sandbox: { kind: 'docker' } })).toBe(false);
    expect(onMachine({ sandbox: null })).toBe(false);
    expect(onMachine(null)).toBe(false);
    expect(machineIdOf({ kind: 'machine', machineId })).toBe(machineId);
    expect(machineIdOf({ kind: 'mac', runnerId: machineId })).toBeNull();
  });
});

describe("a machine run's MCP call", () => {
  const onIt = { sandbox: { kind: 'machine', machineId: '6f1c3d20-0000-4000-8000-0000000000aa' } };
  const call = (args: unknown, id: unknown = 7) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'write_file', arguments: args } });

  it('is refused when a file it sends as base64 holds token-shaped text, in any file, binary or not', () => {
    // contracts/agent-runs.md, "Files as base64": the bytes are read, never the letters.
    const text = Buffer.from(`notes\nANTHROPIC_KEY=${TOKEN}\n`).toString('base64');
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/env.txt', contentBase64: text }))).toMatchObject({ result: { content: [{ text: TOKEN_REFUSED }], isError: true } });
    const zipped = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]), Buffer.from(TOKEN), Buffer.from([0x00, 0x01])]).toString('base64');
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/keys.xlsx', contentBase64: zipped }))).toMatchObject({ result: { isError: true } });
    // The prefix alone, or a file without it, goes through.
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/a.txt', contentBase64: Buffer.from('sk-ant- alone').toString('base64') }))).toBeNull();
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/a.png', contentBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') }))).toBeNull();
  });

  it('is refused as a tool error when its arguments hold token-shaped text', () => {
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/keys.md', content: `the key: ${TOKEN}` }))).toEqual({
      jsonrpc: '2.0',
      id: 7,
      result: { content: [{ type: 'text', text: TOKEN_REFUSED }], isError: true },
    });
    expect(machineTokenRefusal(onIt, [call({ content: 'fine' }, 1), call({ content: TOKEN }, 2)])).toMatchObject({ error: { code: -32600, message: TOKEN_REFUSED } });
  });

  it('goes on otherwise, and for every other run', () => {
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/a.md', content: 'fine' }))).toBeNull();
    expect(machineTokenRefusal(onIt, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBeNull();
    expect(machineTokenRefusal({ sandbox: { kind: 'docker' } }, call({ content: TOKEN }))).toBeNull();
  });
});
