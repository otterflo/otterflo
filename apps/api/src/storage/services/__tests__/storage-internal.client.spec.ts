import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { StorageInternalClient } from '../storage-internal.client.js';

/** The internal API's paths: a bad id fails before any request, and a good one reaches its own path only. */
describe('StorageInternalClient and the ids in its paths', () => {
  const base = 'http://storage.internal:4303';
  const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const other = '0f8fad5b-d9cb-469f-a165-70867728950e';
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

  it("refuses a workspace, folder or node id that isn't one before calling the internal API", async () => {
    const client = new StorageInternalClient({ STORAGE_INTERNAL_URL: base, STORAGE_SERVICE_TOKEN: 'service' } as Env);
    await expect(client.archiveRoot('../../storage-key/export', id)).rejects.toMatchObject({ status: 404 });
    await expect(client.archiveRoot(id, '../x')).rejects.toMatchObject({ status: 404 });
    await expect(client.markRepoFolder(id, 'a/b', 'acme/app')).rejects.toMatchObject({ status: 404 });
    expect(calls).toEqual([]);

    await client.archiveRoot(id, other);
    expect(calls).toEqual([`${base}/internal/v1/workspaces/${id}/roots/${other}`]);
  });
});
