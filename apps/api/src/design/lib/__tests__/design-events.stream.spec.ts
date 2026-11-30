import { describe, expect, it } from 'vitest';
import type { DesignEvent } from '../design-events.js';
import { streamDesignEvents } from '../design-events.stream.js';

function fakeResponse() {
  const written: string[] = [];
  const handlers: Record<string, () => void> = {};
  let ended = false;
  const res = {
    status: () => res,
    setHeader: () => undefined,
    flushHeaders: () => undefined,
    write: (chunk: string) => written.push(chunk),
    end: () => {
      ended = true;
    },
    on: (name: string, handler: () => void) => {
      handlers[name] = handler;
    },
  };
  return { res, written, close: () => handlers.close?.(), ended: () => ended };
}

const events = (written: string[]) =>
  written.filter((chunk) => chunk.includes('data: ')).map((chunk) => JSON.parse(chunk.split('\n').find((l) => l.startsWith('data: '))!.slice(6)) as DesignEvent);

describe('design event streams', () => {
  it('replay first, then stream; an event heard during the replay goes after it, and never twice', async () => {
    const { res, written, close, ended } = fakeResponse();
    let listener: ((event: DesignEvent, raw: string) => void) | null = null;
    const replayed = { type: 'design.activity', id: 'e1', status: 'started' };
    await streamDesignEvents({
      res: res as never,
      subscribe: (next) => {
        listener = next;
        return () => (listener = null);
      },
      recent: async () => {
        // Published while the replay is read: it is both in the list and live.
        listener!(replayed, JSON.stringify(replayed));
        listener!({ type: 'design.comment', commentId: 'c1' }, '{"type":"design.comment","commentId":"c1"}');
        return [{ event: replayed, raw: JSON.stringify(replayed) }];
      },
      heartbeatMs: 60_000,
    });
    listener!({ type: 'design.changed', id: 'e2', nodeIds: ['n1'] }, '{}');
    expect(written[0]).toBe(': connected\n\n');
    expect(events(written).map((e) => e.type)).toEqual(['design.activity', 'design.comment', 'design.changed']);
    close();
    expect(listener).toBeNull();
    expect(ended()).toBe(true);
  });

  it('sends a heartbeat comment while idle', async () => {
    const { res, written, close } = fakeResponse();
    await streamDesignEvents({ res: res as never, subscribe: () => () => undefined, recent: async () => [], heartbeatMs: 5 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    close();
    expect(written.filter((chunk) => chunk === ': ping\n\n').length).toBeGreaterThan(0);
  });
});
