import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageSession } from '../storage-public.client.js';

/** A session's node routes: a bad id fails before any request, and a good one reaches its own path only. */
describe('StorageSession and the ids in its paths', () => {
  const base = 'http://storage.internal:4303';
  const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  let calls: string[];

  beforeEach(() => {
    calls = [];
    vi.stubGlobal('fetch', async (url: string | URL) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ id, path: '/Fernway/brief.md' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads a node by its id, and answers none for an id that climbs or splits, with no request', async () => {
    const session = new StorageSession(base, 'token');
    expect(await session.node('../../internal/v1/storage-key/export')).toBeNull();
    expect(await session.node(`${id}/../../internal/v1/storage-key/export`)).toBeNull();
    await expect(session.saveContent('../x', 1, Buffer.from('x'), 'text/plain')).rejects.toMatchObject({ status: 404, code: 'not_found' });
    await expect(session.readContent('a/b')).rejects.toMatchObject({ status: 404 });
    await expect(session.restore('..', 2)).rejects.toMatchObject({ status: 404 });
    await expect(session.rename('.', 'x.md')).rejects.toMatchObject({ status: 404 });
    expect(calls).toEqual([]);

    expect(await session.node(id)).toMatchObject({ id });
    expect(calls).toEqual([`${base}/v1/nodes/${id}`]);
  });
});
