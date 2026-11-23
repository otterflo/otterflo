import { describe, expect, it, vi } from 'vitest';
import { EventSink } from '../events.js';

const runId = '3f8e1c2a-0000-4000-8000-000000000001';
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function sink() {
  const written: Array<{ type: string; data: Record<string, unknown> }> = [];
  const events = new EventSink({ write: async (_runId, type, data) => void written.push({ type, data: data as Record<string, unknown> }) }, runId);
  return { events, written };
}

describe('the event sink', () => {
  it('writes only text Postgres can store', async () => {
    const { events, written } = sink();
    await events.send('run.finished', {
      status: 'finished',
      summary: `Saved notes\u0000 ${'😀'.slice(0, 1)}`,
      usage: { inputTokens: 1, outputTokens: 1, costCents: 0 },
      changedFiles: ['/General/a\u0000.md'],
    });
    await events.flush();
    expect(written[0]!.data).toMatchObject({ summary: 'Saved notes �', changedFiles: ['/General/a.md'] });
  });

  it('never ends a piece of streamed text on half an emoji, and loses none of it', async () => {
    vi.useFakeTimers();
    try {
      const { events, written } = sink();
      const emoji = '😀';
      // 1,999 characters and then the first half of an emoji reach the 2,000-character flush.
      events.delta('x'.repeat(1_999) + emoji[0]);
      events.delta(`${emoji[1]} done`);
      await vi.advanceTimersByTimeAsync(200);
      await events.send('message.completed', { text: 'all' });
      await events.flush();
      const deltas = written.filter((event) => event.type === 'message.delta').map((event) => String(event.data.text));
      for (const text of deltas) expect(text).not.toMatch(LONE);
      expect(deltas.join('')).toBe(`${'x'.repeat(1_999)}${emoji} done`);
    } finally {
      vi.useRealTimers();
    }
  });
});
