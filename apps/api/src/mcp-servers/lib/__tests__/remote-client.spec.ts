// Calling a custom plugin's tool: what the client makes of a server that answers, refuses, or goes quiet.
import { describe, expect, it } from 'vitest';
import { AddressRefusedError, type FetchLike } from '../guarded-fetch.js';
import { callRemoteTool, listRemoteTools, RemoteError } from '../remote-client.js';

type Message = { id?: number; method: string };
type Answer = () => Response | Promise<Response>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fails =
  (error: Error): Answer =>
  () =>
    Promise.reject(error);

/** An MCP server's answers: it opens a session (`stream`: what it says to the stream beside it), and does `tool` when a tool is called, or `first` instead of anything. */
function server(answers: { tool?: (id: number) => Answer; first?: Answer; stream?: Answer }) {
  const asked: string[] = [];
  const fetch: FetchLike = async (_url, init) => {
    if ((init?.method ?? 'GET').toUpperCase() !== 'POST') return answers.stream ? answers.stream() : new Response(null, { status: 405 });
    const message = JSON.parse(String(init?.body)) as Message;
    asked.push(message.method);
    if (answers.first) return answers.first();
    if (message.method === 'initialize') return json({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'acme-crm', version: '1' } } });
    if (message.method === 'tools/call' || message.method === 'tools/list') return answers.tool!(message.id!)();
    return new Response(null, { status: 202 });
  };
  return { target: { url: 'https://crm.acme.example/mcp', headers: {}, fetch, timeoutMs: 200 }, asked };
}

/** What a tool's call threw. */
async function thrown(answers: Parameters<typeof server>[0]): Promise<{ error: RemoteError; called: number }> {
  const { target, asked } = server(answers);
  const error = await callRemoteTool(target, 'close_ticket', { id: 'T-1' }).then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(RemoteError);
  return { error: error as RemoteError, called: asked.filter((method) => method === 'tools/call').length };
}

describe('callRemoteTool', () => {
  it("answers the tool's result, its own errors included", async () => {
    const done = server({ tool: (id) => () => json({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Closed.' }] } }) });
    expect(await callRemoteTool(done.target, 'close_ticket', {})).toMatchObject({ content: [{ type: 'text', text: 'Closed.' }] });
    const refused = server({ tool: (id) => () => json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'There is no ticket T-1.' } }) });
    expect(await callRemoteTool(refused.target, 'close_ticket', {})).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('There is no ticket T-1.') }] });
  });

  it('says that no answer came back when the server was asked and may have done it', async () => {
    const lost: Array<[string, Answer]> = [
      ['a server that hung up', fails(new Error('socket hang up'))],
      ['a connection cut off', fails(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))],
      ['one that took too long', fails(new Error('crm.acme.example took too long to answer.'))],
      ['one that never answers', () => new Promise<Response>(() => undefined)],
      ['an error of its own', () => new Response('Bad gateway', { status: 502 })],
      ['an answer nobody can read', () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })],
    ];
    for (const [what, answer] of lost) {
      const { error, called } = await thrown({ tool: () => answer });
      expect({ kind: error.kind, message: error.message, called }, what).toEqual({ kind: 'unanswered', message: 'crm.acme.example was asked, but no answer came back.', called: 1 });
    }
  });

  it("doesn't take a lost answer for a refused sign-in, which would call the tool again", async () => {
    const late: Answer = () => new Promise((_, reject) => setTimeout(() => reject(new Error('socket hang up')), 20));
    // The server takes no stream beside the session, and says so with a 401.
    expect((await thrown({ tool: () => late, stream: () => new Response('{}', { status: 401 }) })).error.kind).toBe('unanswered');
  });

  it('tells one that never got there, or that the server turned away, from it', async () => {
    const kinds: Array<[Answer, string]> = [
      [fails(Object.assign(new Error('connect ECONNREFUSED 203.0.113.7:443'), { code: 'ECONNREFUSED' })), 'unreachable'],
      [fails(new AddressRefusedError('private_address', 'crm.acme.example is on a private network.')), 'refused_address'],
      [() => new Response('{}', { status: 401 }), 'unauthorized'],
      [() => new Response('{}', { status: 403 }), 'forbidden'],
      [() => new Response('Too many requests', { status: 429 }), 'protocol'],
    ];
    for (const [answer, kind] of kinds) expect((await thrown({ tool: () => answer })).error.kind).toBe(kind);
    // Before any tool was called, nothing can have been done, whatever went wrong.
    for (const answer of [fails(new Error('socket hang up')), () => new Response('Bad gateway', { status: 502 })] satisfies Answer[]) {
      const { error, called } = await thrown({ first: answer });
      expect(error.kind).not.toBe('unanswered');
      expect(called).toBe(0);
    }
  });

  it('is the only one to say so: a listing that fails changes nothing', async () => {
    const { target } = server({ tool: () => fails(new Error('socket hang up')) });
    await expect(listRemoteTools(target)).rejects.toMatchObject({ kind: 'unreachable' });
  });
});
