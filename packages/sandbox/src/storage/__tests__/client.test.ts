import { describe, expect, it } from 'vitest';
import { FakeStorage } from '../../testing/fake-storage.js';
import { StorageClient, StorageError } from '../client.js';

describe('StorageClient', () => {
  it('asks for a fresh token and retries once after a 401', async () => {
    const storage = new FakeStorage();
    storage.addFile('/Marketing/plan.md', '# Plan');
    storage.validTokens.add('token-2');
    const tokens = ['token-1', 'token-2'];
    const client = new StorageClient({ baseUrl: 'http://storage.test/', token: async () => tokens.shift() ?? 'none', fetch: storage.fetch });
    const nodes = await client.tree();
    expect(nodes.map((node) => node.path)).toEqual(['/Marketing', '/Marketing/plan.md']);
    expect(storage.requests.map((request) => request.token)).toEqual(['token-1', 'token-2']);
  });

  it('reads content with its version', async () => {
    const storage = new FakeStorage();
    const id = storage.addFile('/Marketing/plan.md', '# Plan');
    storage.saveAsSomeoneElse('/Marketing/plan.md', '# Plan v2');
    const client = new StorageClient({ baseUrl: 'http://storage.test', token: async () => 't', fetch: storage.fetch });
    const content = await client.read(id);
    expect(new TextDecoder().decode(content.bytes)).toBe('# Plan v2');
    expect(content.version).toBe(2);
  });

  it('turns a stale save into a conflict with the current version', async () => {
    const storage = new FakeStorage();
    const id = storage.addFile('/Marketing/plan.md', '# Plan');
    storage.saveAsSomeoneElse('/Marketing/plan.md', '# Marcus was here');
    const client = new StorageClient({ baseUrl: 'http://storage.test', token: async () => 't', fetch: storage.fetch });
    const error = await client.save(id, new TextEncoder().encode('# Mine'), { baseVersion: 1 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StorageError);
    expect(error).toMatchObject({ status: 409, code: 'conflict', current: { version: 2 } });
    expect(storage.text('/Marketing/plan.md')).toBe('# Marcus was here');
  });

  it('returns null when resolving a missing path', async () => {
    const storage = new FakeStorage();
    const client = new StorageClient({ baseUrl: 'http://storage.test', token: async () => 't', fetch: storage.fetch });
    expect(await client.resolve('/Nope/file.md')).toBeNull();
  });

  it('reports an unreachable service plainly', async () => {
    const client = new StorageClient({
      baseUrl: 'http://storage.test',
      token: async () => 't',
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(client.tree()).rejects.toMatchObject({ status: 503, code: 'storage_unavailable', message: 'The storage service is not reachable.' });
  });
});
