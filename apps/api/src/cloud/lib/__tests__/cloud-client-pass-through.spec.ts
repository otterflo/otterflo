import { describe, expect, it } from 'vitest';
import { CloudClient } from '../cloud-client.js';
import type { CloudTransport, TransportRequest } from '../cloud-transport.js';
import { CloudError } from '../cloud-wire.js';

const SERVER = '0b9c2f3e-1d4a-4c5b-9e8f-7a6b5c4d3e2f';
const WS = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';

function client(transport: CloudTransport, seen: Array<{ status: number; code: string | null }> = []) {
  return new CloudClient({
    baseUrl: 'https://api.otterflo.example',
    transport,
    version: '2026.12.0',
    credentials: async () => ({ authorization: 'Bearer ofck_live_secret', serverId: SERVER }),
    observe: (outcome) => seen.push({ status: outcome.status, code: outcome.code }),
  });
}

describe("the cloud client's pass-through (GitHub's REST through Otterflo Cloud)", () => {
  it("answers an upstream's answer as it is, any status, with the caller's headers but never its own authorization", async () => {
    const sent: TransportRequest[] = [];
    const seen: Array<{ status: number; code: string | null }> = [];
    const c = client(async (request) => {
      sent.push(request);
      return { status: 404, headers: { 'otterflo-upstream': 'github', etag: 'W/"1"' }, text: '{"message":"Not Found"}' };
    }, seen);
    const answer = await c.passThrough({
      method: 'GET',
      path: '/v1/github/installations/9001/api/repos/acme/app/branches/x',
      workspaceId: WS,
      headers: { accept: 'application/vnd.github+json', 'if-none-match': 'W/"0"', authorization: 'token stolen' },
      upstreamHeader: 'Otterflo-Upstream',
    });
    expect(answer).toMatchObject({ status: 404, text: '{"message":"Not Found"}', headers: { etag: 'W/"1"' } });
    expect(sent[0]!.headers).toMatchObject({ authorization: 'Bearer ofck_live_secret', 'otterflo-workspace': WS, 'if-none-match': 'W/"0"', accept: 'application/vnd.github+json' });
    // The cloud answered: the link is fine, whatever GitHub said.
    expect(seen).toEqual([{ status: 200, code: null }]);
  });

  it("throws the cloud's own refusals, and reads only the first bytes it is asked for", async () => {
    const refused = client(async () => ({ status: 404, headers: {}, text: '{"error":{"code":"not_found","message":"Not linked.","details":{"reason":"not_allowlisted"}}}' }));
    const error = await refused.passThrough({ method: 'GET', path: '/v1/github/installations/9001/api/x', workspaceId: WS, upstreamHeader: 'otterflo-upstream' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CloudError);
    expect(error).toMatchObject({ status: 404, code: 'not_found', details: { reason: 'not_allowlisted' } });

    let asked: number | undefined;
    const raw = client(async (request) => {
      asked = request.maxBytes;
      return { status: 200, headers: { 'otterflo-upstream': 'github' }, text: 'abc', bytes: new Uint8Array([97, 98, 99]) };
    });
    const answer = await raw.passThrough({ method: 'GET', path: '/v1/github/installations/9001/api/raw', upstreamHeader: 'otterflo-upstream', maxBytes: 2 });
    expect(asked).toBe(2);
    expect(Buffer.from(answer.bytes!).toString()).toBe('abc');
  });
});
