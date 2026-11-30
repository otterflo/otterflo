import { describe, expect, it } from 'vitest';
import { FileTooLargeError, readCapped } from '../storage-http.js';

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
