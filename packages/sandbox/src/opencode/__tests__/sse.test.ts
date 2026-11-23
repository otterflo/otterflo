import { describe, expect, it } from 'vitest';
import { parseServerSentEvents, type ServerSentEvent } from '../sse.js';

async function collect(chunks: string[]) {
  async function* body() {
    for (const chunk of chunks) yield new TextEncoder().encode(chunk);
  }
  const events = [];
  for await (const event of parseServerSentEvents(body())) events.push(event);
  return events;
}

describe('parseServerSentEvents', () => {
  it('reads data lines and skips heartbeat comments', async () => {
    const events = await collect(['data: {"type":"server.connected"}\n\n: heartbeat\n\ndata: {"type":"a"}\n\n']);
    expect(events).toEqual([{ data: '{"type":"server.connected"}' }, { data: '{"type":"a"}' }]);
  });

  it('joins events split across chunks, and multi-line data', async () => {
    const events = await collect(['da', 'ta: one\ndata: two\n', '\nevent: x\nid: 7\ndata: {"a"', ':1}\n\n']);
    expect(events).toEqual([{ data: 'one\ntwo' }, { event: 'x', id: '7', data: '{"a":1}' }]);
  });

  it('accepts CRLF line endings and a last event without a blank line', async () => {
    const events = await collect(['data: a\r\n\r\ndata: b']);
    expect(events).toEqual([{ data: 'a' }, { data: 'b' }]);
  });

  it('finds a blank line split across chunks, in every place it can split', async () => {
    const stream = 'data: one\r\n\r\ndata: two\n\ndata: three\r\rdata: four\n\n';
    for (let size = 1; size <= 5; size++) {
      const chunks = Array.from({ length: Math.ceil(stream.length / size) }, (_, i) => stream.slice(i * size, (i + 1) * size));
      expect(await collect(chunks), `chunks of ${size}`).toEqual([{ data: 'one' }, { data: 'two' }, { data: 'three' }, { data: 'four' }]);
    }
  });

  it('keeps a character split across chunks whole', async () => {
    async function* body() {
      const bytes = new TextEncoder().encode('data: Grüße 😀\n\n');
      for (let i = 0; i < bytes.length; i += 3) yield bytes.subarray(i, i + 3);
    }
    const events: ServerSentEvent[] = [];
    for await (const event of parseServerSentEvents(body())) events.push(event);
    expect(events).toEqual([{ data: 'Grüße 😀' }]);
  });

  it('ends the stream when one event is over the limit', async () => {
    async function* body() {
      yield new TextEncoder().encode('data: {"type":"server.connected"}\n\n');
      for (;;) yield new TextEncoder().encode(`data: ${'x'.repeat(100)}`);
    }
    const events: ServerSentEvent[] = [];
    await expect(
      (async () => {
        for await (const event of parseServerSentEvents(body(), 1_000)) events.push(event);
      })(),
    ).rejects.toThrow('The event stream sent an event longer than 1000 characters.');
    expect(events).toEqual([{ data: '{"type":"server.connected"}' }]);
  });
});
