import { describe, expect, it } from 'vitest';
import { decideTurn, type HelperWaitState, liveState, pastSlice, waitedTooLong, waitState, wakeDue, wakeLost } from '../helper-state.js';

const helper = (id: string, state: HelperWaitState['state'], unread = state === 'finished' || state === 'failed' || state === 'stopped'): HelperWaitState => ({
  helper: id,
  state,
  unread,
});

describe("a helper's state", () => {
  it("comes from its run while it goes, and from its row while it waits for a place or once it ended", () => {
    expect(liveState('pending', null)).toBe('pending');
    expect(liveState('queued', { status: 'queued' })).toBe('queued');
    expect(liveState('queued', { status: 'running' })).toBe('working');
    expect(liveState('queued', { status: 'waiting_approval' })).toBe('needs_person');
    // A helper leading helpers of its own, waiting for them, is still working.
    expect(liveState('queued', { status: 'waiting_helpers' })).toBe('working');
    // Its run ended before its row heard.
    expect(liveState('queued', { status: 'failed' })).toBe('failed');
    expect(liveState('finished', { status: 'running' })).toBe('finished');
  });
});

describe('a helper as waiting reads it', () => {
  const row = (state: HelperWaitState['state'], resultReadAt: Date | null = null) => ({ taskId: 'DEV-13', state, resultReadAt });

  it('is unread once it ended and its lead had no result, and read after', () => {
    expect(waitState(row('finished'), 'finished')).toEqual({ helper: 'DEV-13', state: 'finished', unread: true });
    expect(waitState(row('failed', new Date()), 'failed')).toEqual({ helper: 'DEV-13', state: 'failed', unread: false });
    expect(waitState(row('queued'), 'needs_person')).toEqual({ helper: 'DEV-13', state: 'needs_person', unread: false });
  });

  it("still goes while its run ended and its hook hasn't kept its result: its lead waits for it", () => {
    const onItsWay = waitState(row('queued'), 'finished');
    expect(onItsWay).toEqual({ helper: 'DEV-13', state: 'working', unread: false });
    // A turn that ends then parks for it, rather than finishing without its result.
    expect(decideTurn({ messages: 0, helpers: [onItsWay], wait: null })).toEqual({ next: 'park' });
    // And no wake goes out without it: another's news waits, unless it failed.
    const other = { helper: 'DEV-14', state: 'finished' as const, unread: true };
    expect(wakeDue({ until: 'all', helpers: null }, [other, onItsWay])).toBe(false);
    expect(wakeDue({ until: 'all', helpers: null }, [{ ...other, state: 'failed' }, onItsWay])).toBe(true);
  });
});

describe('wake conditions', () => {
  it('wake for nothing the lead has read already', () => {
    expect(wakeDue(null, [helper('DEV-13', 'finished', false), helper('DEV-14', 'working')])).toBe(false);
  });

  it('with `all`, wake once every one ended, or as soon as one failed or was stopped', () => {
    const all = { until: 'all' as const, helpers: null };
    expect(wakeDue(all, [helper('DEV-13', 'finished'), helper('DEV-14', 'working')])).toBe(false);
    expect(wakeDue(all, [helper('DEV-13', 'finished'), helper('DEV-14', 'finished')])).toBe(true);
    expect(wakeDue(all, [helper('DEV-13', 'failed'), helper('DEV-14', 'working')])).toBe(true);
    expect(wakeDue(all, [helper('DEV-13', 'stopped'), helper('DEV-14', 'needs_person')])).toBe(true);
    // Nothing given is `all`.
    expect(wakeDue(null, [helper('DEV-13', 'finished'), helper('DEV-14', 'pending')])).toBe(false);
  });

  it('with `any`, wake when one ended', () => {
    expect(wakeDue({ until: 'any', helpers: null }, [helper('DEV-13', 'finished'), helper('DEV-14', 'working')])).toBe(true);
  });

  it('count only the helpers waited for, until nothing is going at all', () => {
    const wait = { until: 'all' as const, helpers: ['DEV-14'] };
    expect(wakeDue(wait, [helper('DEV-13', 'finished'), helper('DEV-14', 'working'), helper('DEV-15', 'working')])).toBe(false);
    expect(wakeDue(wait, [helper('DEV-13', 'working'), helper('DEV-14', 'finished'), helper('DEV-15', 'working')])).toBe(true);
    // Every helper ended: the lead hears whatever it waited for.
    expect(wakeDue(wait, [helper('DEV-13', 'finished'), helper('DEV-14', 'finished', false)])).toBe(true);
  });
});

describe("turn-ended's three answers", () => {
  it('prompts a helper with its messages first', () => {
    expect(decideTurn({ messages: 2, helpers: [helper('DEV-13', 'working')], wait: null })).toEqual({ next: 'messages' });
  });

  it('finishes a run that leads nothing, or whose helpers all ended and were read', () => {
    expect(decideTurn({ messages: 0, helpers: null, wait: null })).toEqual({ next: 'finish' });
    expect(decideTurn({ messages: 0, helpers: [helper('DEV-13', 'finished', false)], wait: null })).toEqual({ next: 'finish' });
  });

  it('parks a lead whose helpers still go, and never finishes it', () => {
    expect(decideTurn({ messages: 0, helpers: [helper('DEV-13', 'working'), helper('DEV-14', 'pending')], wait: null })).toEqual({ next: 'park' });
    expect(decideTurn({ messages: 0, helpers: [helper('DEV-13', 'finished'), helper('DEV-14', 'working')], wait: null })).toEqual({ next: 'park' });
  });

  it('prompts a lead whose helpers all ended during its turn with their news, instead of parking it', () => {
    expect(decideTurn({ messages: 0, helpers: [helper('DEV-13', 'finished'), helper('DEV-14', 'failed')], wait: null })).toEqual({ next: 'results' });
    expect(decideTurn({ messages: 0, helpers: [helper('DEV-13', 'failed'), helper('DEV-14', 'working')], wait: null })).toEqual({ next: 'results' });
  });
});

describe("the sweep's clock", () => {
  const now = new Date('2026-12-06T12:00:00Z');

  it('wakes a lead after 24 hours of waiting', () => {
    expect(waitedTooLong(new Date('2026-12-05T12:00:01Z'), now)).toBe(false);
    expect(waitedTooLong(new Date('2026-12-05T12:00:00Z'), now)).toBe(true);
    expect(waitedTooLong(null, now)).toBe(false);
  });

  it('takes a wake as lost when it was never asked for, or over a minute ago', () => {
    expect(wakeLost(null, now)).toBe(true);
    expect(wakeLost(new Date('2026-12-06T11:59:30Z'), now)).toBe(false);
    expect(wakeLost(new Date('2026-12-06T11:58:59Z'), now)).toBe(true);
  });

  it("stops a Mac helper past its slice's minutes, not counting the time its cards waited", () => {
    const startedAt = new Date('2026-12-06T11:40:00Z');
    expect(pastSlice({ startedAt, heldMs: 0, maxMinutes: 15 }, now)).toBe(true);
    expect(pastSlice({ startedAt, heldMs: 10 * 60_000, maxMinutes: 15 }, now)).toBe(false);
    expect(pastSlice({ startedAt: null, heldMs: 0, maxMinutes: 15 }, now)).toBe(false);
  });

  // contracts/agent-swarms.md, "Asking the person: decision cards": a run that asked its person waits as a lead does.
  it('parks a run whose decision card waits for its person, after its messages and its news', () => {
    expect(decideTurn({ messages: 0, helpers: null, wait: null, cards: 1 })).toEqual({ next: 'park' });
    expect(decideTurn({ messages: 0, helpers: [], wait: null, cards: 0 })).toEqual({ next: 'finish' });
    expect(decideTurn({ messages: 2, helpers: null, wait: null, cards: 1 })).toEqual({ next: 'messages' });
    const news = [{ helper: 'DEV-13', state: 'finished' as const, unread: true }];
    expect(decideTurn({ messages: 0, helpers: news, wait: null, cards: 1 })).toEqual({ next: 'results' });
    const read = [{ helper: 'DEV-13', state: 'finished' as const, unread: false }];
    expect(decideTurn({ messages: 0, helpers: read, wait: null, cards: 1 })).toEqual({ next: 'park' });
    expect(decideTurn({ messages: 0, helpers: read, wait: null })).toEqual({ next: 'finish' });
  });
});
