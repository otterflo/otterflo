import { describe, expect, it } from 'vitest';
import { type ChangeEvent, isHiddenPath, mayHaveGone, parseChangeEvent, sinceVisit, visibleEvents, withoutHidden } from '../changes.js';

const GENERAL = '11111111-1111-4111-8111-111111111111';
const DESIGN = '22222222-2222-4222-8222-222222222222';
const ALEX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const node = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-06T12:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3600_000).toISOString();

/** A change event, newest-first lists are built by the tests. */
function event(seq: number, patch: Partial<ChangeEvent> & { node?: number }): ChangeEvent {
  const { node: n = 1, ...rest } = patch;
  return {
    seq,
    nodeId: node(n),
    rootId: GENERAL,
    fromRootId: null,
    parentId: GENERAL,
    kind: 'update',
    nodeKind: 'file',
    name: `file-${n}.md`,
    path: `/General/file-${n}.md`,
    version: 2,
    size: 10,
    mediaType: 'text/markdown',
    by: { userId: SAM, name: 'Sam Taylor', agent: null, runId: null, device: null },
    at: hoursAgo(1),
    ...rest,
  };
}

describe('parseChangeEvent', () => {
  it('reads an event as the storage service publishes it', () => {
    const stored = {
      seq: 9,
      workspaceId: 'ignored',
      nodeId: node(1),
      rootId: GENERAL,
      fromRootId: null,
      parentId: GENERAL,
      kind: 'update',
      nodeKind: 'file',
      name: 'plan.md',
      path: '/General/plan.md',
      version: 3,
      size: 2048,
      mediaType: 'text/markdown',
      by: { userId: ALEX, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' }, runId: RUN, device: "Alex's Mac" },
      at: '2026-12-06T10:00:00.000Z',
    };
    expect(parseChangeEvent(stored, 9)).toEqual({
      seq: 9,
      nodeId: node(1),
      rootId: GENERAL,
      fromRootId: null,
      parentId: GENERAL,
      kind: 'update',
      nodeKind: 'file',
      name: 'plan.md',
      path: '/General/plan.md',
      version: 3,
      size: 2048,
      mediaType: 'text/markdown',
      by: { userId: ALEX, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' }, runId: RUN, device: "Alex's Mac" },
      at: '2026-12-06T10:00:00.000Z',
    });
  });

  it("fills in what older events leave out, and drops a run id that isn't one", () => {
    const older = { nodeId: node(1), rootId: GENERAL, parentId: GENERAL, kind: 'create', nodeKind: 'folder', name: 'Launch', path: '/General/Launch', version: null, by: { userId: SAM, name: 'Sam Taylor', agent: null, runId: 'nope' }, at: '2026-12-06T10:00:00.000Z' };
    expect(parseChangeEvent(older, 4)).toMatchObject({ fromRootId: null, size: null, mediaType: null, version: null, by: { agent: null, runId: null, device: null } });
  });

  it("leaves out what Home can't use", () => {
    const good = { nodeId: node(1), rootId: GENERAL, parentId: GENERAL, kind: 'update', nodeKind: 'file', name: 'a.md', path: '/General/a.md', by: { userId: SAM, name: 'Sam' }, at: '2026-12-06T10:00:00.000Z' };
    expect(parseChangeEvent(good, 1)).not.toBeNull();
    expect(parseChangeEvent(null, 1)).toBeNull();
    expect(parseChangeEvent({ ...good, nodeId: 'not-a-uuid' }, 1)).toBeNull();
    expect(parseChangeEvent({ ...good, kind: 'teleport' }, 1)).toBeNull();
    // A move as the feed sends it out of a token's view: no name or path.
    expect(parseChangeEvent({ ...good, kind: 'move', name: null, path: null }, 1)).toBeNull();
    expect(parseChangeEvent({ ...good, by: null }, 1)).toBeNull();
    expect(parseChangeEvent({ ...good, at: 'yesterday' }, 1)).toBeNull();
  });
});

describe('visibleEvents', () => {
  const reader = { userId: SAM, roots: new Set([GENERAL]) };

  it("keeps changes in folders the reader can open, and drops the others'", () => {
    const events = [event(3, { node: 2, rootId: DESIGN, path: '/Design/file-2.md' }), event(2, { node: 1 }), event(1, { node: 3 })];
    expect(visibleEvents(events, reader).map((each) => each.seq)).toEqual([2, 1]);
  });

  it("drops every change of a file that moved where the reader can't follow", () => {
    const events = [
      event(4, { node: 1, kind: 'move', rootId: DESIGN, fromRootId: GENERAL, path: '/Design/file-1.md' }),
      event(3, { node: 1 }),
      event(2, { node: 2 }),
      event(1, { node: 1, kind: 'create' }),
    ];
    expect(visibleEvents(events, reader).map((each) => each.seq)).toEqual([2]);
  });

  it('keeps what a file did once it came into view, not before', () => {
    const events = [
      event(3, { node: 1 }),
      event(2, { node: 1, kind: 'move', rootId: GENERAL, fromRootId: DESIGN }),
      event(1, { node: 1, rootId: DESIGN, path: '/Design/file-1.md' }),
    ];
    expect(visibleEvents(events, reader).map((each) => each.seq)).toEqual([3, 2]);
  });
});

describe('mayHaveGone', () => {
  const reader = { userId: SAM, roots: new Set([GENERAL]) };
  const EVENTS = node(90);
  /** A folder that goes from General to Design, which the reader can't open. */
  const goes = (seq: number, patch: Parameters<typeof event>[1] = {}) =>
    event(seq, { node: 91, kind: 'move', nodeKind: 'folder', rootId: DESIGN, fromRootId: GENERAL, parentId: DESIGN, name: 'Raises', path: '/Design/Raises', version: null, ...patch });
  const inDoubt = (events: ChangeEvent[]) => [...mayHaveGone(visibleEvents(events, reader), events, reader)];

  it("is what last changed before a folder went where the reader can't follow, with the folder each was in", () => {
    const events = [
      // Changed since: it's there.
      event(7, { node: 1, parentId: EVENTS }),
      goes(6),
      event(5, { node: 1, parentId: EVENTS }),
      event(4, { node: 2, parentId: EVENTS }),
      event(3, { node: 3, parentId: node(91), kind: 'delete' }),
      // Right in General: only a move of its own takes it from there.
      event(2, { node: 4 }),
      event(1, { node: 2, parentId: GENERAL }),
    ];
    expect(inDoubt(events)).toEqual([
      [node(2), EVENTS],
      [node(3), node(91)],
    ]);
  });

  it('is nothing while no folder went out of view', () => {
    const file = event(1, { node: 2, parentId: EVENTS });
    expect(inDoubt([file])).toEqual([]);
    // One that came into view, one that moved inside Design, and a file that went alone.
    expect(inDoubt([goes(2, { rootId: GENERAL, fromRootId: DESIGN, parentId: GENERAL }), file])).toEqual([]);
    expect(inDoubt([goes(2, { fromRootId: null }), file])).toEqual([]);
    expect(inDoubt([goes(2, { node: 3, nodeKind: 'file' }), file])).toEqual([]);
  });
});

describe('withoutHidden', () => {
  it('tells dotfiles and anything in a dot-folder from the rest', () => {
    expect(isHiddenPath('/My files/.otterflo-demo')).toBe(true);
    expect(isHiddenPath('/General/.cache/notes.md')).toBe(true);
    expect(isHiddenPath('/General/Welcome.md')).toBe(false);
    expect(isHiddenPath('/General/v1.2 notes.md')).toBe(false);
  });

  it("leaves out hidden files by where each file is now, as the tree doesn't show them", () => {
    const events = [
      // The demo's marker in My files: hidden.
      event(6, { node: 1, name: '.otterflo-demo', path: '/My files/.otterflo-demo' }),
      // Renamed out of a dotfile: shows, every change of it.
      event(5, { node: 2, kind: 'rename', name: 'draft.md', path: '/General/draft.md' }),
      event(4, { node: 2, name: '.draft.md', path: '/General/.draft.md' }),
      // Renamed to a dotfile: gone, with its changes from before.
      event(3, { node: 3, kind: 'rename', name: '.old.md', path: '/General/.old.md' }),
      event(2, { node: 3, path: '/General/old.md' }),
      event(1, { node: 4 }),
    ];
    expect(withoutHidden(events).map((each) => each.seq)).toEqual([5, 4, 1]);
  });
});

describe('sinceVisit', () => {
  const base = { userId: ALEX, now: NOW, limit: 10, complete: true };

  it('lists the changes after the previous visit, newest first', () => {
    const visible = [event(12, { node: 1 }), event(11, { node: 2 }), event(10, { node: 3 }), event(9, { node: 4 })];
    const { events, more } = sinceVisit(visible, { ...base, baseline: { at: new Date(hoursAgo(5)), seq: 10 }, scanned: visible });
    expect(events.map((each) => each.seq)).toEqual([12, 11]);
    expect(more).toBe(false);
  });

  it("leaves out the reader's own direct changes and share roots, and keeps an agent's change for them", () => {
    const visible = [
      event(5, { node: 1, by: { userId: ALEX, name: 'Alex Morgan', agent: null, runId: null, device: null } }),
      event(4, { node: 2, by: { userId: ALEX, name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' }, runId: RUN, device: null } }),
      event(3, { nodeId: DESIGN, rootId: DESIGN, parentId: null, nodeKind: 'folder', kind: 'create', name: 'Design', path: '/Design' }),
      event(2, { node: 3 }),
    ];
    const { events } = sinceVisit(visible, { ...base, baseline: { at: new Date(hoursAgo(5)), seq: 1 }, scanned: visible });
    expect(events.map((each) => each.seq)).toEqual([4, 2]);
  });

  it("gives the reader's own direct changes too when they ask for them, and still no share roots", () => {
    const visible = [
      event(5, { node: 1, by: { userId: ALEX, name: 'Alex Morgan', agent: null, runId: null, device: null } }),
      event(4, { nodeId: DESIGN, rootId: DESIGN, parentId: null, nodeKind: 'folder', kind: 'create', name: 'Design', path: '/Design', by: { userId: ALEX, name: 'Alex Morgan', agent: null, runId: null, device: null } }),
      event(3, { node: 3 }),
    ];
    const input = { ...base, baseline: { at: new Date(hoursAgo(5)), seq: 1 }, scanned: visible };
    expect(sinceVisit(visible, { ...input, own: true }).events.map((each) => each.seq)).toEqual([5, 3]);
    expect(sinceVisit(visible, { ...input, own: false }).events.map((each) => each.seq)).toEqual([3]);
  });

  it("never lets the reader's own saves push out what others changed", () => {
    const mine = { userId: ALEX, name: 'Alex Morgan', agent: null, runId: null, device: null };
    // A morning of writing in one page, on top of two changes by Sam and one by an agent for the reader.
    const saves = Array.from({ length: 40 }, (_, index) => event(100 - index, { node: 9, by: mine }));
    const others = [
      event(12, { node: 1 }),
      event(11, { node: 2, by: { ...mine, agent: { id: 'claude-code', name: 'Claude Code' }, runId: RUN } }),
      event(10, { node: 3 }),
    ];
    const visible = [...saves, ...others];
    const input = { ...base, baseline: { at: new Date(hoursAgo(5)), seq: 1 }, scanned: visible, own: true };
    const { events, more } = sinceVisit(visible, input);
    expect(events.map((each) => each.seq)).toEqual([100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 12, 11, 10]);
    expect(more).toBe(true);
    // The others' changes are the same, asked with `own` or without.
    expect(events.filter((each) => each.seq < 13)).toEqual(sinceVisit(visible, { ...input, own: false }).events);
    // Each side has the whole limit to itself, the others' too.
    expect(sinceVisit(visible, { ...input, limit: 2 })).toMatchObject({ events: [{ seq: 100 }, { seq: 99 }, { seq: 12 }, { seq: 11 }], more: true });
    expect(sinceVisit(visible, { ...input, limit: 40 }).more).toBe(false);
  });

  it('covers the last 7 days without a previous visit', () => {
    const visible = [event(3, { node: 1, at: hoursAgo(2) }), event(2, { node: 2, at: hoursAgo(24 * 6) }), event(1, { node: 3, at: hoursAgo(24 * 8) })];
    const { events } = sinceVisit(visible, { ...base, baseline: null, scanned: visible });
    expect(events.map((each) => each.seq)).toEqual([3, 2]);
  });

  it('says there is more past the limit, and when the scan stopped while still after the baseline', () => {
    const visible = [event(5, { node: 1 }), event(4, { node: 2 }), event(3, { node: 3 })];
    expect(sinceVisit(visible, { ...base, limit: 2, baseline: { at: new Date(hoursAgo(9)), seq: 0 }, scanned: visible })).toMatchObject({ more: true });
    // The scan read its whole limit: older changes after the baseline may be left.
    expect(sinceVisit(visible, { ...base, complete: false, baseline: { at: new Date(hoursAgo(9)), seq: 0 }, scanned: visible }).more).toBe(true);
    // It read past the baseline: nothing older counts.
    expect(sinceVisit(visible, { ...base, complete: false, baseline: { at: new Date(hoursAgo(9)), seq: 3 }, scanned: visible }).more).toBe(false);
  });
});
