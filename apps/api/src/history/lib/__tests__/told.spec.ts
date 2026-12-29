import { describe, expect, it } from 'vitest';
import type { ChangeEvent, ChangeKind, Reader } from '../../../files-home/lib/changes.js';
import type { StorageNode } from '../../../storage/lib/storage.types.js';
import { foldersOf, isAgents, isAskedFor, type Place, tell, type TracedChange } from '../told.js';

/** Share roots: two team folders, and Alex's Private folder. */
const GENERAL = 'general';
const MARKETING = 'marketing';
const PRIVATE = 'private-of-alex';
const NAMES: Record<string, string> = { [GENERAL]: 'General', [MARKETING]: 'Marketing', [PRIVATE]: 'Private' };

/** Alex owns the workspace. Sam is in no team, so General is all they open. */
const alex: Reader = { userId: 'alex', roots: new Set([GENERAL, MARKETING, PRIVATE]) };
const sam: Reader = { userId: 'sam', roots: new Set([GENERAL]) };

const by = { userId: 'alex', name: 'Alex Morgan', agent: null, runId: null, device: null };

function line(kind: ChangeKind, patch: Partial<ChangeEvent> = {}): ChangeEvent {
  const { rootId = GENERAL, name = 'plan.md' } = patch;
  return {
    seq: 1,
    nodeId: 'plan',
    rootId,
    fromRootId: null,
    parentId: rootId,
    kind,
    nodeKind: 'file',
    name,
    path: `/${NAMES[rootId]}/${name}`,
    version: 2,
    size: 1,
    mediaType: 'text/markdown',
    by,
    at: '2026-12-06T09:00:00.000Z',
    ...patch,
  };
}

/** A change of one line, with the lines around it. `last` is its own line unless something came after. */
const change = (newest: ChangeEvent, around: { last?: ChangeEvent; before?: ChangeEvent | null } = {}): TracedChange => ({ newest, oldest: newest, last: around.last ?? newest, before: around.before ?? null });

function node(id: string, path: string, rootId = GENERAL): StorageNode {
  return { id, rootId, parentId: rootId, kind: 'file', name: path.split('/').at(-1)!, path } as StorageNode;
}

/** What the storage service gives a reader: the share roots they can open, and these. */
const given = (reader: Reader, ...nodes: StorageNode[]) =>
  new Map([...[...reader.roots].map((root) => node(root, `/${NAMES[root]}`, root)), ...nodes].map((each) => [each.id, each]));

describe('tell', () => {
  it('tells of a file that is there, with where it was', () => {
    expect(tell(change(line('update')), sam, given(sam, node('plan', '/General/plan.md')))).toEqual({
      rootId: GENERAL,
      name: 'plan.md',
      path: '/General/plan.md',
      parentId: GENERAL,
      before: null,
      gone: false,
    });
  });

  it('tells nothing of a change in a folder the reader can’t open, though the file is somewhere they can', () => {
    const there = node('plan', '/General/plan.md');
    expect(tell(change(line('update', { rootId: MARKETING })), sam, given(sam, there))).toBeNull();
    expect(tell(change(line('update', { rootId: MARKETING })), alex, given(alex, there))).not.toBeNull();
  });

  it('tells nothing of a file that moved out of the reader’s view, or whose folder did', () => {
    const toPrivate = line('move', { rootId: PRIVATE, fromRootId: GENERAL });
    expect(tell(change(line('update'), { last: toPrivate }), sam, given(sam))).toBeNull();
    // Its folder moved: the file has no line of its own for that.
    expect(tell(change(line('update', { parentId: 'launch' })), sam, given(sam))).toBeNull();
    expect(tell(change(line('update'), { last: toPrivate }), alex, given(alex, node('plan', '/Private/plan.md', PRIVATE)))).toMatchObject({ path: '/General/plan.md', gone: false });
  });

  it('tells nothing of one item somebody shared from a folder the reader can’t open', () => {
    // The storage service gives them the file, and the folder it is in, for that share.
    const shared = [node('plan', '/Shared with you/plan.md', PRIVATE), node('launch', '/Shared with you/launch', PRIVATE)];
    expect(tell(change(line('update'), { last: line('move', { rootId: PRIVATE, parentId: 'launch' }) }), sam, given(sam, ...shared))).toBeNull();
    expect(tell(change(line('update'), { last: line('delete', { rootId: PRIVATE, parentId: 'launch' }) }), sam, given(sam, shared[1]!))).toBeNull();
  });

  describe('a deleted file', () => {
    it('is told where the reader can open the folder it was in', () => {
      const deleted = line('delete', { parentId: 'launch', path: '/General/launch/plan.md' });
      const launch = node('launch', '/General/launch');
      expect(tell(change(deleted), sam, given(sam, launch))).toMatchObject({ name: 'plan.md', path: '/General/launch/plan.md', parentId: 'launch', gone: true });
      expect(tell(change(line('create', { parentId: 'launch' }), { last: deleted }), sam, given(sam, launch))).toMatchObject({ gone: true });
      // The folder went too: its own line says so, and stands for what was in it.
      expect(tell(change(deleted), sam, given(sam))).toBeNull();
    });

    it('isn’t told when it was deleted elsewhere, nor its earlier changes', () => {
      const elsewhere = line('delete', { rootId: MARKETING });
      expect(tell(change(line('update'), { last: elsewhere }), sam, given(sam))).toBeNull();
      // Its folder is the reader's to open now, and wasn't theirs when the file was deleted in it.
      const inPrivate = line('delete', { rootId: PRIVATE, parentId: 'launch' });
      expect(tell(change(line('update'), { last: inPrivate }), sam, given(sam, node('launch', '/General/launch')))).toBeNull();
    });

    it('isn’t told when the log only says it changed: it left some other way', () => {
      expect(tell(change(line('update')), sam, given(sam))).toBeNull();
      expect(tell(change(line('restore')), sam, given(sam))).toBeNull();
    });

    it('is there again once it was brought back', () => {
      const back = line('restore', { seq: 9 });
      expect(tell(change(line('delete'), { last: back }), sam, given(sam, node('plan', '/General/plan.md')))).toMatchObject({ gone: false });
    });
  });

  describe('its place then', () => {
    it('is the folder as it is called now, with the name the file had', () => {
      const then = line('update', { parentId: 'launch', name: 'draft.md', path: '/General/Old name/draft.md' });
      expect(tell(change(then), sam, given(sam, node('plan', '/General/final.md'), node('launch', '/General/Launch')))).toMatchObject({ name: 'draft.md', path: '/General/Launch/draft.md', parentId: 'launch' });
    });

    it('isn’t told when that folder is somebody else’s now: the file is told as it is', () => {
      const then = line('update', { parentId: 'layoffs', name: 'draft.md', path: '/General/Layoffs/draft.md' });
      const now = node('plan', '/General/final.md');
      expect(tell(change(then), sam, given(sam, now))).toEqual({ rootId: GENERAL, name: 'final.md', path: '/General/final.md', parentId: null, before: null, gone: false });
      // As the storage service answers for a folder that is shared with them alone.
      expect(tell(change(then), sam, given(sam, now, node('layoffs', '/Shared with you/Layoffs', PRIVATE)))).toMatchObject({ path: '/General/final.md', parentId: null });
      // Deleted since, from a folder they can open.
      const deleted = line('delete', { name: 'final.md' });
      expect(tell(change(then, { last: deleted }), sam, given(sam))).toMatchObject({ name: 'final.md', path: '/General/final.md', parentId: null, gone: true });
    });

    it('isn’t told for a move into that folder: there is nothing else to say', () => {
      const into = line('move', { parentId: 'layoffs' });
      expect(tell(change(into, { before: line('create') }), sam, given(sam, node('plan', '/General/plan.md')))).toBeNull();
    });
  });

  describe('its place before', () => {
    const there = node('plan', '/General/plan.md');
    const before = (newest: ChangeEvent, was: ChangeEvent | null, reader: Reader, ...nodes: StorageNode[]): Place | null | undefined => tell(change(newest, { before: was }), reader, given(reader, there, ...nodes))?.before;

    it('is told for a rename and a move the reader can follow', () => {
      expect(before(line('rename'), line('update', { name: 'draft.md' }), sam)).toEqual({ name: 'draft.md', path: '/General/draft.md', parentId: GENERAL });
      expect(before(line('move'), line('update', { parentId: 'launch', path: '/General/Old/plan.md' }), sam, node('launch', '/General/Launch'))).toEqual({ name: 'plan.md', path: '/General/Launch/plan.md', parentId: 'launch' });
      expect(before(line('move', { fromRootId: MARKETING }), line('create', { rootId: MARKETING }), alex)).toEqual({ name: 'plan.md', path: '/Marketing/plan.md', parentId: MARKETING });
    });

    it('isn’t told for a file that came out of a folder they can’t open, nor its name there', () => {
      const was = line('rename', { rootId: PRIVATE, name: 'layoffs.md' });
      const out = line('move', { fromRootId: PRIVATE });
      expect(before(out, was, sam)).toBeNull();
      expect(before(out, was, alex)).toEqual({ name: 'layoffs.md', path: '/Private/layoffs.md', parentId: PRIVATE });
    });

    it('isn’t told when a line is missing and the last one known was somebody else’s', () => {
      // An older line has no `fromRootId`, and one the log lost can't say that it was renamed in between.
      expect(before(line('move'), line('update', { rootId: PRIVATE, name: 'layoffs.md' }), sam)).toBeNull();
      expect(before(line('rename'), line('update', { rootId: PRIVATE, name: 'layoffs.md' }), sam)).toBeNull();
      expect(before(line('rename'), null, sam)).toBeNull();
    });

    it('isn’t told when its folder was somebody else’s then, though it is theirs to open now', () => {
      // The folder came out of Private with the file in it, which was renamed there before.
      const was = line('rename', { rootId: PRIVATE, parentId: 'interviews', name: 'candidate names.md' });
      expect(before(line('rename', { parentId: 'interviews' }), was, sam, node('interviews', '/General/Interviews'))).toBeNull();
    });

    it('isn’t told when the way there led through a folder they can’t open', () => {
      // It was made in General. Its folder went into Private, was renamed there, and the file came out of it.
      expect(before(line('move', { fromRootId: PRIVATE }), line('create', { parentId: 'layoffs' }), sam, node('layoffs', '/General/Layoffs'))).toBeNull();
    });

    it('isn’t told when the folder it was in is somebody else’s now, or gone', () => {
      const was = line('update', { parentId: 'layoffs', path: '/General/Layoffs/plan.md' });
      expect(before(line('move'), was, sam)).toBeNull();
      expect(before(line('move'), was, sam, node('layoffs', '/Shared with you/Layoffs', PRIVATE))).toBeNull();
    });

    it('isn’t told when it was hidden', () => {
      expect(before(line('rename'), line('update', { name: '.draft.md' }), sam)).toBeNull();
      expect(before(line('move'), line('update', { parentId: 'cache', path: '/General/.cache/plan.md' }), sam, node('cache', '/General/.cache'))).toBeNull();
    });

    it('is only for renames and moves', () => {
      for (const kind of ['create', 'update', 'delete', 'restore'] as const) expect(before(line(kind), line('update', { name: 'draft.md' }), sam), kind).toBeNull();
    });
  });

  it('tells nothing of a file at a hidden path now', () => {
    expect(tell(change(line('update')), sam, given(sam, node('plan', '/General/.plan.md')))).toBeNull();
    expect(tell(change(line('update', { parentId: 'work' }), { last: line('delete', { parentId: 'work' }) }), sam, given(sam, node('work', '/General/.work')))).toBeNull();
    expect(tell(change(line('update'), { last: line('delete', { path: '/General/.plan.md', name: '.plan.md' }) }), sam, given(sam))).toBeNull();
  });
});

describe('foldersOf', () => {
  it('is every folder a change could be told with, once each', () => {
    expect(foldersOf(change(line('move', { parentId: 'b' }), { last: line('update', { parentId: 'c' }), before: line('create', { parentId: 'a' }) }))).toEqual(['c', 'b', 'a']);
    expect(foldersOf(change(line('update', { parentId: 'b' }), { before: line('create', { parentId: 'a' }) }))).toEqual(['b']);
    expect(foldersOf(change(line('rename', { parentId: null }), { before: line('create', { parentId: null }) }))).toEqual([]);
  });
});

describe('isAskedFor', () => {
  const everyone = { roots: sam.roots, who: 'everyone' as const };

  it('leaves out other share roots, share roots themselves, and hidden paths', () => {
    expect(isAskedFor(change(line('update')), everyone)).toBe(true);
    expect(isAskedFor(change(line('update', { rootId: MARKETING })), everyone)).toBe(false);
    expect(isAskedFor(change(line('rename', { nodeId: GENERAL, parentId: null, path: '/General' })), everyone)).toBe(false);
    for (const path of ['/General/.plan.md', '/General/.cache/plan.md']) expect(isAskedFor(change(line('update', { path })), everyone), path).toBe(false);
  });

  it('tells people from agents, and Otterflo itself is one', () => {
    const agent = { ...by, agent: { id: 'claude-code', name: 'Claude Code' } };
    const otterflo = { ...by, userId: 'otterflo-projects-mover', name: 'Otterflo' };
    expect([by, agent, otterflo].map(isAgents)).toEqual([false, true, true]);
    for (const [author, who, asked] of [
      [by, 'people', true],
      [by, 'agents', false],
      [agent, 'people', false],
      [agent, 'agents', true],
      [otterflo, 'agents', true],
      [agent, 'everyone', true],
    ] as const) {
      expect(isAskedFor(change(line('update', { by: author })), { roots: sam.roots, who }), `${author.name}, ${who}`).toBe(asked);
    }
  });
});
