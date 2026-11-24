import { describe, expect, it } from 'vitest';
import type { StoredRunEvent } from '../run-events.js';
import { streamRunEvents } from '../run-events.stream.js';

/** A response that keeps what was written. */
function fakeResponse() {
  const written: string[] = [];
  const handlers: Record<string, () => void> = {};
  const res = {
    status: () => res,
    setHeader: () => undefined,
    flushHeaders: () => undefined,
    write: (chunk: string) => written.push(chunk),
    end: () => handlers.close?.(),
    on: (name: string, handler: () => void) => {
      handlers[name] = handler;
    },
  };
  return { res, written };
}

/** A hub that hands live events to the stream's listener when told to. */
function fakeHub() {
  let listener: ((event: StoredRunEvent) => void) | null = null;
  return {
    hub: {
      subscribe: (_runId: string, next: (event: StoredRunEvent) => void) => {
        listener = next;
        return () => (listener = null);
      },
    },
    push: (event: StoredRunEvent) => listener?.(event),
  };
}

const frames = (written: string[]) =>
  written
    .filter((chunk) => chunk.startsWith('id: '))
    .map((chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: '))!.slice(6)) as Record<string, unknown>);

describe('run event streams', () => {
  it('read an event that came live without its answer from the table instead', async () => {
    const table: StoredRunEvent[] = [{ runId: 'r1', seq: 1, type: 'step.started', data: { stepId: 'q1' } }];
    const { res, written } = fakeResponse();
    const { hub, push } = fakeHub();
    await streamRunEvents({
      req: {} as never,
      res: res as never,
      runId: 'r1',
      since: 0,
      load: async (after) => table.filter((event) => event.seq > after),
      isEnded: async () => false,
      hub: hub as never,
      pingMs: 60_000,
    });
    const answer = { tool: 'query_source', rows: [['a•••@quillfeather.example']] };
    table.push({ runId: 'r1', seq: 2, type: 'step.finished', data: { stepId: 'q1', status: 'ok', answer } });
    push({ runId: 'r1', seq: 2, type: 'step.finished', data: { stepId: 'q1', status: 'ok' }, reload: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(frames(written)).toEqual([
      { seq: 1, stepId: 'q1' },
      { seq: 2, stepId: 'q1', status: 'ok', answer },
    ]);
    expect(written.join('')).not.toContain('reload');
    table.push({ runId: 'r1', seq: 3, type: 'run.finished', data: { status: 'finished' } });
    push(table[2]!);
  });
});
