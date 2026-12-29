import { describe, expect, it } from 'vitest';
import { CloudClient } from '../cloud-client.js';
import type { CloudTransport, TransportRequest } from '../cloud-transport.js';
import { CloudError } from '../cloud-wire.js';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const WS = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';

function client(transport: CloudTransport, extra: { linked?: boolean; ensure?: (ws: string, force: boolean) => Promise<void>; seen?: Array<{ status: number; code: string | null }> } = {}) {
  return new CloudClient({
    baseUrl: 'https://api.otterflo.example',
    transport,
    version: '2026.12.0',
    credentials: async () => (extra.linked === false ? null : { authorization: 'Bearer ofck_live_secret', serverId: SERVER }),
    ensureWorkspace: extra.ensure,
    observe: (outcome) => extra.seen?.push({ status: outcome.status, code: outcome.code }),
  });
}

describe('the cloud client (contracts/cloud-services.md, "The wire")', () => {
  it('sends the key, the server, the version, the workspace and the idempotency key', async () => {
    const sent: TransportRequest[] = [];
    const registered: string[] = [];
    const c = client(
      async (request) => {
        sent.push(request);
        return { status: 200, headers: { 'otterflo-request-id': 'req_1' }, text: '{"ok":true}' };
      },
      { ensure: async (ws) => void registered.push(ws) },
    );
    const answer = await c.request({ method: 'POST', path: '/v1/calls', workspaceId: WS, body: { a: 1 }, idempotencyKey: 'of-1', waitSeconds: 25 });
    expect(answer).toMatchObject({ status: 200, body: { ok: true }, requestId: 'req_1' });
    expect(sent[0]!.url).toBe('https://api.otterflo.example/v1/calls');
    expect(sent[0]!.headers).toMatchObject({
      authorization: 'Bearer ofck_live_secret',
      'otterflo-server': SERVER,
      'otterflo-version': '2026.12.0',
      'otterflo-workspace': WS,
      'idempotency-key': 'of-1',
      prefer: 'wait=25',
      'content-type': 'application/json',
    });
    // A call that waits 25 seconds gets 55.
    expect(sent[0]!.timeoutMs).toBe(55_000);
    expect(registered).toEqual([WS]);
  });

  it('turns refusals into CloudErrors and notes what the link should know', async () => {
    const seen: Array<{ status: number; code: string | null }> = [];
    const refused = client(async () => ({ status: 401, headers: {}, text: '{"error":{"code":"instance_revoked","message":"Revoked."}}' }), { seen });
    const error = await refused.request({ method: 'GET', path: '/v1/instance' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudError);
    expect(error).toMatchObject({ status: 401, code: 'instance_revoked', message: 'Revoked.' });
    expect(seen).toEqual([{ status: 401, code: 'instance_revoked' }]);

    const down = client(async () => {
      throw new Error('ECONNREFUSED');
    }, { seen });
    await expect(down.request({ method: 'GET', path: '/v1/instance' })).rejects.toMatchObject({ status: 0, code: 'unreachable' });
    expect(seen.at(-1)).toEqual({ status: 0, code: 'unreachable' });
  });

  it('refuses without a link, and sends no credentials to a public route', async () => {
    const sent: TransportRequest[] = [];
    const transport: CloudTransport = async (request) => {
      sent.push(request);
      return { status: 200, headers: {}, text: '{}' };
    };
    await expect(client(transport, { linked: false }).request({ method: 'GET', path: '/v1/instance' })).rejects.toMatchObject({ code: 'not_linked', status: 409 });
    await client(transport).request({ method: 'POST', path: '/v1/instance/link-codes/exchange', body: {}, auth: 'none' });
    expect(sent[0]!.headers.authorization).toBeUndefined();
  });

  it('registers a workspace the cloud lost, then tries once more', async () => {
    let calls = 0;
    const forced: boolean[] = [];
    const c = client(
      async () => {
        calls += 1;
        return calls === 1
          ? { status: 404, headers: {}, text: JSON.stringify({ error: { code: 'not_found', message: 'Not registered.', details: { workspace: 'not_registered' } } }) }
          : { status: 200, headers: {}, text: '{"accounts":[]}' };
      },
      { ensure: async (_ws, force) => void forced.push(force) },
    );
    await expect(c.request({ method: 'GET', path: '/v1/accounts', workspaceId: WS })).resolves.toMatchObject({ status: 200 });
    expect(forced).toEqual([false, true, false]);
  });

  it('says so when a request never left, and claims nothing when only its answer is missing', async () => {
    const call = { method: 'POST' as const, path: '/v1/calls', workspaceId: WS, body: {} };
    const failing = (facts: object) => client(async () => Promise.reject(Object.assign(new Error('fetch failed'), facts)));
    await expect(failing({ cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED', syscall: 'connect' }) }).request(call)).rejects.toMatchObject({ code: 'unreachable', notSent: true });
    await expect(failing({ cause: Object.assign(new Error('closed'), { code: 'UND_ERR_SOCKET' }) }).request(call)).rejects.toMatchObject({ code: 'unreachable', notSent: false });
    const answers = (status: number, extra?: Parameters<typeof client>[1], details?: object) => client(async () => ({ status, headers: {}, text: JSON.stringify({ error: { code: 'x', message: 'No.', details } }) }), extra);
    await expect(answers(503).request(call)).rejects.toMatchObject({ status: 503, notSent: false });
    // The workspace is registered first: whatever happens to that, the call itself wasn't sent.
    const ensure = async (_ws: string, force: boolean) => {
      if (force) throw new CloudError(503, 'unavailable', 'No.');
    };
    await expect(answers(404, { ensure }, { workspace: 'not_registered' }).request(call)).rejects.toMatchObject({ status: 503, code: 'unavailable', notSent: true });
    await expect(answers(200, { ensure: () => ensure(WS, true) }).request(call)).rejects.toMatchObject({ status: 503, notSent: true });
  });
});
