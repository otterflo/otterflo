import { describe, expect, it, vi } from 'vitest';
import type { StoredRunEvent } from '../../../runs/lib/run-events.js';
import { withLateEnds } from '../late-ends.js';

const RUN = '11111111-1111-4111-8111-111111111111';
const FIRST = '22222222-2222-4222-8222-222222222222';
const SECOND = '33333333-3333-4333-8333-333333333333';
const NEWER = '44444444-4444-4444-8444-444444444444';
const AT = new Date('2026-12-27T09:00:00.000Z');

const event = (seq: number, type: string, data: Record<string, unknown>): StoredRunEvent => ({ runId: RUN, seq, type, data });
const asks = (seq: number, id: unknown, more: Record<string, unknown> = {}) =>
  event(seq, 'approval.requested', { approval: { id, title: 'Send it?', status: 'pending', decision: null, message: null, decidedAt: null, plugin: { items: 1 }, ...more }, roots: ['r1'] });

describe('withLateEnds', () => {
  it('looks nothing up for a run that asked for no card, or for one it can not know', async () => {
    const query = vi.fn(async () => []);
    const events = [event(1, 'run.started', {}), asks(2, 'not-an-id'), event(3, 'approval.requested', { approval: null }), event(4, 'approval.resolved', { approvalId: FIRST })];
    expect(await withLateEnds(query, RUN, events)).toBe(events);
    expect(await withLateEnds(query, RUN, [])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('asks once for all the cards, and leaves the events as they are when none ended late', async () => {
    const query = vi.fn(async () => []);
    const events = [asks(1, FIRST), event(2, 'message.delta', { text: 'Hi' }), asks(3, SECOND)];
    expect(await withLateEnds(query, RUN, events)).toBe(events);
    expect(query).toHaveBeenCalledExactlyOnceWith(expect.any(String), [RUN, [FIRST, SECOND]]);
  });

  it('says how those ended, on the event that asked and nowhere else', async () => {
    const events = [asks(1, FIRST), event(2, 'approval.resolved', { approvalId: FIRST, status: 'waiting' }), asks(3, SECOND), event(4, 'run.finished', {})];
    const read = await withLateEnds(
      async () => [
        { id: FIRST, status: 'canceled', decision: null, decided_at: AT, replaced_by: NEWER },
        { id: SECOND, status: 'denied', decision: 'deny', decided_at: AT, replaced_by: null },
      ],
      RUN,
      events,
    );
    const { approval } = events[0]!.data as { approval: Record<string, unknown> };
    expect(read[0]).toEqual({ ...events[0], data: { approval: { ...approval, status: 'canceled', decision: null, decidedAt: AT, plugin: { items: 1, replacedBy: NEWER } }, roots: ['r1'] } });
    expect(read[2]!.data.approval).toMatchObject({ id: SECOND, status: 'denied', decision: 'deny', message: null, decidedAt: AT, plugin: { items: 1 } });
    expect(read[2]!.data.approval).not.toHaveProperty('plugin.replacedBy');
    expect([read[1], read[3]]).toEqual([events[1], events[3]]);
    // What is stored stays as it was asked.
    expect(approval.status).toBe('pending');
  });
});
