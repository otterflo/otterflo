import { describe, expect, it } from 'vitest';
import { OpencodeClient, OpencodeError, readText } from '../client.js';

/** A body of `count` chunks of 1 KiB each. */
function chunks(count: number): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (let i = 0; i < count; i++) controller.enqueue(new Uint8Array(1024).fill(0x61));
      controller.close();
    },
  });
}

describe('answers from OpenCode', () => {
  it('are read up to a limit, and no further', async () => {
    await expect(readText(new Response(chunks(10)), 4 * 1024)).rejects.toMatchObject({ name: 'OpencodeError', status: 502 });
    expect(await readText(new Response(chunks(2)), 4 * 1024)).toBe('a'.repeat(2048));
    expect(await readText(new Response(null), 10)).toBe('');
  });

  it('fail a call whose answer is over the limit', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const client = new OpencodeClient({ baseUrl: 'http://opencode.test', password: 'p', fetch: async () => new Response(body, { status: 200 }) });
    const error = await client.info().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OpencodeError);
    expect((error as Error).message).toBe('OpenCode sent an answer larger than 32 MiB.');
    expect(cancelled).toBe(true);
  });
});
