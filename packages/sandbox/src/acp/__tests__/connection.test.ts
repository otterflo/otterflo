import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { AcpConnection, AcpError } from '../connection.js';

function pair(handlers: Partial<{ onRequest: (method: string, params: unknown) => Promise<unknown>; onNotification: (method: string, params: unknown) => void }> = {}) {
  const fromAgent = new PassThrough();
  const toAgent = new PassThrough();
  const written: unknown[] = [];
  toAgent.on('data', (chunk: Buffer) => {
    for (const line of chunk.toString().split('\n').filter(Boolean)) written.push(JSON.parse(line));
  });
  const logs: string[] = [];
  const connection = new AcpConnection({
    input: fromAgent,
    output: toAgent,
    onRequest: handlers.onRequest ?? (async () => ({})),
    onNotification: handlers.onNotification ?? (() => {}),
    log: (message) => logs.push(message),
  });
  return { connection, agent: (message: unknown) => fromAgent.write(`${JSON.stringify(message)}\n`), written, fromAgent, logs };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('AcpConnection', () => {
  it('sends requests as JSON lines and matches the answers', async () => {
    const { connection, agent, written } = pair();
    const answer = connection.request('initialize', { protocolVersion: 1 });
    await tick();
    expect(written).toEqual([{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } }]);
    agent({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } });
    expect(await answer).toEqual({ protocolVersion: 1 });
  });

  it('rejects with the error the agent sent', async () => {
    const { connection, agent } = pair();
    const answer = connection.request('session/new', {});
    agent({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Authentication required' } });
    await expect(answer).rejects.toMatchObject({ name: 'AcpError', code: -32000, message: 'Authentication required' });
  });

  it('answers requests from the agent, with an error for unknown methods', async () => {
    const { agent, written } = pair({
      onRequest: async (method) => {
        if (method === 'session/request_permission') return { outcome: { outcome: 'cancelled' } };
        throw new AcpError(-32601, `No ${method}`);
      },
    });
    agent({ jsonrpc: '2.0', id: 0, method: 'session/request_permission', params: {} });
    agent({ jsonrpc: '2.0', id: 'x', method: 'fs/read_text_file', params: {} });
    await tick();
    await tick();
    expect(written).toEqual([
      { jsonrpc: '2.0', id: 0, result: { outcome: { outcome: 'cancelled' } } },
      { jsonrpc: '2.0', id: 'x', error: { code: -32601, message: 'No fs/read_text_file' } },
    ]);
  });

  it('passes notifications on, and skips lines that are not JSON', async () => {
    const seen: string[] = [];
    const { agent, fromAgent, logs } = pair({ onNotification: (method) => seen.push(method) });
    fromAgent.write('Starting agent...\n');
    agent({ jsonrpc: '2.0', method: 'session/update', params: {} });
    await tick();
    expect(seen).toEqual(['session/update']);
    expect(logs).toEqual(['The agent wrote a line that is not JSON']);
  });

  it('fails waiting requests when the agent goes away', async () => {
    const { connection, fromAgent } = pair();
    const answer = connection.request('session/prompt', {});
    fromAgent.end();
    await expect(answer).rejects.toThrow('The agent closed the connection.');
    await expect(connection.request('session/prompt', {})).rejects.toThrow('The agent is not running.');
  });
});
