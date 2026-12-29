import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { FileTooLargeError, idSegment, pathSegment, readCapped, StorageError, storageJson } from '../storage-http.js';

/** A response whose body comes in chunks, with or without a content-length. */
function response(chunks: string[], length?: number): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: length === undefined ? {} : { 'content-length': String(length) } });
}

describe('readCapped', () => {
  it('reads a body up to the limit', async () => {
    expect((await readCapped(response(['ab', 'cd'], 4), 4)).toString()).toBe('abcd');
    expect((await readCapped(response(['ab', 'cd']), 4)).toString()).toBe('abcd');
  });

  it('refuses a larger body by its length, or as it streams in', async () => {
    await expect(readCapped(response(['abcde'], 5), 4)).rejects.toEqual(new FileTooLargeError(5, 4));
    await expect(readCapped(response(['ab', 'cd', 'e']), 4)).rejects.toBeInstanceOf(FileTooLargeError);
  });
});

describe('storageJson', () => {
  it('takes an answer that breaks off for storage being away, as a refused connection is', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
      response.write('{"cursor":"7","nodes":[', () => response.destroy());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const asked = () => storageJson(`http://127.0.0.1:${port}`, '/v1/tree', { token: 't' });
    try {
      await expect(asked()).rejects.toMatchObject({ name: 'StorageError', status: 503, unavailable: true });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    await expect(asked()).rejects.toMatchObject({ name: 'StorageError', status: 503, unavailable: true });
  });
});

describe('path segments', () => {
  const base = 'http://storage.internal:4303/';
  const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

  it('takes an id as it is, and refuses anything that is not one before a request', () => {
    expect(idSegment(id)).toBe(id);
    for (const bad of ['../../internal/v1/storage-key/export', '..', '.', '', 'a/b', `${id}/../x`, `${id}?x=1`, `${id}#x`, '%2e%2e', `../${id}`]) {
      expect(() => idSegment(bad), bad).toThrow(StorageError);
    }
    expect(() => idSegment('..', 'workspace')).toThrow("There's no workspace with that id.");
  });

  it("encodes any other value, so `../`, slashes, `?` and `#` can't leave their segment", () => {
    const climbing = new URL(`/v1/nodes/${pathSegment('../../internal/v1/storage-key/export')}/content`, base);
    expect([climbing.host, climbing.pathname]).toEqual(['storage.internal:4303', '/v1/nodes/..%2F..%2Finternal%2Fv1%2Fstorage-key%2Fexport/content']);
    const tricky = new URL(`/v1/nodes/${pathSegment('a/b?c=1#d')}/content`, base);
    expect([tricky.pathname, tricky.search, tricky.hash]).toEqual(['/v1/nodes/a%2Fb%3Fc%3D1%23d/content', '', '']);
    // An encoded step stays encoded: the URL never reads it as `..`.
    expect(new URL(`/v1/nodes/${pathSegment('%2e%2e')}/content`, base).pathname).toBe('/v1/nodes/%252e%252e/content');
    // A whole `.` or `..` would be a step, and an empty segment none: refused.
    for (const step of ['..', '.', '']) expect(() => pathSegment(step), step).toThrow(StorageError);
  });
});
