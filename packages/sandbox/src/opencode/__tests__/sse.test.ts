import { describe, expect, it } from 'vitest';
import { parseServerSentEvents } from '../sse.js';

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
});
