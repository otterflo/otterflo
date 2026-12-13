import { expandCase, readCases } from '@otterflo/policy/cases';
import { describe, expect, it } from 'vitest';
import { machineIdOf, machineTokenRefusal, onMachine, TOKEN_REFUSED, TOKEN_TOO_DEEP } from '../anthropic-tokens.js';

const TOKEN = `sk-ant-oat01-${'x'.repeat(40)}`;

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
  const refused = (text: string, id: unknown = 7) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } });

  // The rule the runner applies too (packages/policy/cases/credentials.json).
  it.each(readCases('credentials').values.map((each) => [each.name, each] as const))('follows the shared case: %s', (_name, each) => {
    const answer = machineTokenRefusal(onIt, call(expandCase(each.value)));
    expect(answer).toEqual(each.finding === null ? null : refused(each.finding === 'token' ? TOKEN_REFUSED : TOKEN_TOO_DEEP));
  });

  it('is refused when an object key holds token-shaped text, which it once passed', () => {
    expect(machineTokenRefusal(onIt, call({ [TOKEN]: 'value', path: '/Notes/a.md' }))).toEqual(refused(TOKEN_REFUSED));
    expect(machineTokenRefusal(onIt, call({ rows: [{ cells: { [`note ${TOKEN}`]: 1 } }] }))).toEqual(refused(TOKEN_REFUSED));
  });

  it('is refused when its arguments nest too deeply to be checked, which it once passed unchecked', () => {
    let deep: unknown = { text: TOKEN };
    for (let i = 0; i < 40; i++) deep = { inner: deep };
    // The token lies past where anything is looked at: the call is refused all the same.
    expect(machineTokenRefusal(onIt, call(deep))).toEqual(refused(TOKEN_TOO_DEEP));
    let fine: unknown = 'fine';
    for (let i = 0; i < 33; i++) fine = { inner: fine };
    expect(machineTokenRefusal(onIt, call(fine))).toBeNull();
  });

  it('is refused when a file it sends as base64 holds token-shaped text, in any file, binary or not', () => {
    // contracts/agent-runs.md, "Files as base64": the bytes are read, as any decoder would read them.
    const text = Buffer.from(`notes\nANTHROPIC_KEY=${TOKEN}\n`).toString('base64');
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/env.txt', contentBase64: text }))).toEqual(refused(TOKEN_REFUSED));
    const zipped = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]), Buffer.from(TOKEN), Buffer.from([0x00, 0x01])]).toString('base64');
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/keys.xlsx', contentBase64: zipped }))).toMatchObject({ result: { isError: true } });
    // The prefix alone, or a file without it, goes through.
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/a.txt', contentBase64: Buffer.from('sk-ant- alone').toString('base64') }))).toBeNull();
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/a.png', contentBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') }))).toBeNull();
  });

  it('is refused as a tool error when its arguments hold token-shaped text, a batch whole', () => {
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/keys.md', content: `the key: ${TOKEN}` }))).toEqual(refused(TOKEN_REFUSED));
    expect(machineTokenRefusal(onIt, [call({ content: 'fine' }, 1), call({ content: TOKEN }, 2)])).toEqual({ jsonrpc: '2.0', error: { code: -32600, message: TOKEN_REFUSED }, id: null });
  });

  it('goes on otherwise, and for every other run', () => {
    expect(machineTokenRefusal(onIt, call({ path: '/Notes/a.md', content: 'fine' }))).toBeNull();
    expect(machineTokenRefusal(onIt, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBeNull();
    expect(machineTokenRefusal({ sandbox: { kind: 'docker' } }, call({ content: TOKEN }))).toBeNull();
  });
});
