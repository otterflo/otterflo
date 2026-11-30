import { describe, expect, it } from 'vitest';
import { entryOf, LineReader, terminalEventOfLine, unreachable } from '../terminal-routes.js';

describe("which instance holds a sign-in terminal, framework-free", () => {
  it('reads the holding instance\'s lines as terminal events, and skips heartbeats and junk', () => {
    expect(terminalEventOfLine(JSON.stringify({ type: 'output', data: { data: 'aGk=' } }))).toEqual({ type: 'output', data: { data: 'aGk=' } });
    expect(terminalEventOfLine(JSON.stringify({ type: 'ended', data: { reason: 'closed', signIn: 'signed_out', message: 'Start again.' } }))).toEqual({
      type: 'ended',
      data: { reason: 'closed', signIn: 'signed_out', message: 'Start again.' },
    });
    expect(terminalEventOfLine(JSON.stringify({ type: 'ended', data: { reason: 'nonsense', signIn: 'signing_in' } }))).toEqual({ type: 'ended', data: { reason: 'exited', signIn: 'signed_out' } });
    expect(terminalEventOfLine('')).toBeNull();
    expect(terminalEventOfLine('not json')).toBeNull();
    expect(terminalEventOfLine(JSON.stringify({ type: 'output', data: { data: 7 } }))).toBeNull();
  });

  it('splits a stream into lines across chunks', () => {
    const lines: string[] = [];
    const reader = new LineReader();
    reader.push('{"a":', (line) => lines.push(line));
    reader.push('1}\n\n{"b"', (line) => lines.push(line));
    reader.push(':2}\n', (line) => lines.push(line));
    expect(lines).toEqual(['{"a":1}', '', '{"b":2}']);
  });

  it('tells a stopped instance from a slow one', () => {
    const failed = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
    expect(unreachable(failed('ECONNREFUSED'))).toBe(true);
    expect(unreachable(failed('ENOTFOUND'))).toBe(true);
    expect(unreachable(failed('UND_ERR_HEADERS_TIMEOUT'))).toBe(false);
    expect(unreachable(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).toBe(false);
    expect(unreachable(null)).toBe(false);
  });

  it('reads an entry only when every field is there', () => {
    const entry = { instance: 'i-1', url: 'http://api-blue:4302', machineId: 'm', userId: 'u' };
    expect(entryOf(JSON.stringify(entry))).toEqual(entry);
    expect(entryOf(JSON.stringify({ ...entry, url: '' }))).toBeNull();
    expect(entryOf('{')).toBeNull();
    expect(entryOf(null)).toBeNull();
  });
});
