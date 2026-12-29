import { describe, expect, it, vi } from 'vitest';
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

  it("sends the agent's thinking and plan as events of their own, with the steps' paths", async () => {
    const table: StoredRunEvent[] = [
      { runId: 'r1', seq: 1, type: 'thought.delta', data: { text: 'Checking the dates.' } },
      { runId: 'r1', seq: 2, type: 'plan.updated', data: { entries: [{ content: 'Fix the dates', status: 'in_progress' }] } },
      { runId: 'r1', seq: 3, type: 'step.started', data: { stepId: 's1', paths: ['/Development/app/dates.ts'] } },
      { runId: 'r1', seq: 4, type: 'run.finished', data: { status: 'finished' } },
    ];
    const { res, written } = fakeResponse();
    const { hub } = fakeHub();
    await streamRunEvents({
      req: {} as never,
      res: res as never,
      runId: 'r1',
      since: 0,
      load: async (after) => table.filter((event) => event.seq > after),
      isEnded: async () => true,
      hub: hub as never,
      pingMs: 60_000,
    });
    const text = written.join('');
    expect(text).toContain('event: thought.delta\n');
    expect(text).toContain('event: plan.updated\n');
    expect(frames(written).slice(0, 3)).toEqual([
      { seq: 1, text: 'Checking the dates.' },
      { seq: 2, entries: [{ content: 'Fix the dates', status: 'in_progress' }] },
      { seq: 3, stepId: 's1', paths: ['/Development/app/dates.ts'] },
    ]);
  });

  it("never sends the API's own events, and goes on past their numbers without a gap", async () => {
    const table: StoredRunEvent[] = [
      { runId: 'r1', seq: 1, type: 'message.delta', data: { text: 'Hi' } },
      { runId: 'r1', seq: 2, type: 'view.roots', data: { roots: ['7a1c2d3e-0000-4000-8000-00000000000a'] } },
    ];
    const seen: string[] = [];
    const { res, written } = fakeResponse();
    const { hub, push } = fakeHub();
    let loads = 0;
    await streamRunEvents({
      req: {} as never,
      res: res as never,
      runId: 'r1',
      since: 0,
      load: async (after) => {
        loads++;
        return table.filter((event) => event.seq > after);
      },
      isEnded: async () => false,
      hub: hub as never,
      // A shared chat's reader still sees it go by, for what it hides after.
      transform: async (event) => {
        seen.push(event.type);
        return event;
      },
      pingMs: 60_000,
    });
    const loaded = loads;
    table.push({ runId: 'r1', seq: 3, type: 'message.delta', data: { text: ' there' } });
    push(table[2]!);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(frames(written)).toEqual([
      { seq: 1, text: 'Hi' },
      { seq: 3, text: ' there' },
    ]);
    expect(written.join('')).not.toContain('view.roots');
    expect(seen).toEqual(['message.delta', 'view.roots', 'message.delta']);
    expect(loads).toBe(loaded);
    table.push({ runId: 'r1', seq: 4, type: 'run.finished', data: { status: 'finished' } });
    push(table[3]!);
  });

  it("end, with nothing more sent, once the reader can't see the run any more", async () => {
    const table: StoredRunEvent[] = [{ runId: 'r1', seq: 1, type: 'message.delta', data: { text: 'Hi' } }];
    const { res, written } = fakeResponse();
    const { hub, push } = fakeHub();
    let may = true;
    let asked = 0;
    let closed = false;
    await streamRunEvents({
      req: {} as never,
      res: { ...res, end: () => (closed = true) } as never,
      runId: 'r1',
      since: 0,
      load: async (after) => table.filter((event) => event.seq > after),
      isEnded: async () => false,
      hub: hub as never,
      allowed: async () => {
        asked++;
        return may;
      },
      pingMs: 5,
    });
    await vi.waitFor(() => expect(asked).toBeGreaterThan(1));
    table.push({ runId: 'r1', seq: 2, type: 'message.delta', data: { text: ' there' } });
    push(table[1]!);
    await vi.waitFor(() => expect(frames(written)).toHaveLength(2));
    expect(closed).toBe(false);
    may = false;
    await vi.waitFor(() => expect(closed).toBe(true));
    table.push({ runId: 'r1', seq: 3, type: 'message.delta', data: { text: ', only for Alex' } });
    push(table[2]!);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(frames(written)).toEqual([
      { seq: 1, text: 'Hi' },
      { seq: 2, text: ' there' },
    ]);
  });
});
