import { describe, expect, it, vi } from 'vitest';
import type { RunFileChange, RunFileChanges } from '../../../runs/lib/run-types.js';
import { allFileChanges, fileChangesFor, INDEXED_WITHIN_MS, lineTotal, readFileChanges } from '../file-changes.js';
import { readerFor, type TeamRoot } from '../hidden-parts.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const GENERAL = id(1);
const FINANCE = id(2);
const teams: TeamRoot[] = [
  { id: 't1', name: 'General', key: 'GEN', rootId: GENERAL },
  { id: 't2', name: 'Finance', key: 'FIN', rootId: FINANCE },
];
/** A member of General, not Finance. */
const member = readerFor(teams, { all: false, roots: new Set([GENERAL]) });
const owner = readerFor(teams, { all: true, roots: new Set() });

const COUNTED = '2026-12-26T10:00:00.000Z';
/** Whether the index is still without the run's last saves. */
const LATE = true;
const CAUGHT_UP = false;

const file = (n: number, path: string, added: number | null, removed: number | null): RunFileChange => ({ nodeId: id(100 + n), path, version: n + 1, baseVersion: n, added, removed });
const plan = file(1, '/General/plan.md', 12, 3);
const photo = file(2, '/General/photo.png', null, null);
const q4 = file(3, '/Finance/q4.md', 40, 7);
const counted = (files: RunFileChange[], missing: string[] = []): RunFileChanges => ({ files, missing, added: 52, removed: 10, countedAt: COUNTED });
/** Where the index has them: each at a path in a folder. */
const at = (...places: Array<[RunFileChange, string, string]>) => new Map(places.map(([each, path, rootId]) => [each.nodeId, { path, rootId }]));
const HOME = at([plan, plan.path, GENERAL], [photo, photo.path, GENERAL], [q4, q4.path, FINANCE]);

describe('lineTotal', () => {
  it('adds up what was counted, and is null when nothing was', () => {
    expect(lineTotal([1, null, 2])).toBe(3);
    expect(lineTotal([0, null])).toBe(0);
    expect(lineTotal([null, null])).toBeNull();
    expect(lineTotal([])).toBeNull();
  });
});

describe('allFileChanges', () => {
  it('lists every counted file, its numbers and their total, and never which ones could not be counted', () => {
    expect(allFileChanges(counted([plan, q4], ['/General/gone.md']))).toEqual({ files: [plan, q4], added: 52, removed: 10, countedAt: COUNTED });
  });

  it('is null for a run that is not counted, and for one with no file to list', () => {
    expect(allFileChanges(null)).toBeNull();
    expect(allFileChanges(counted([], ['/General/gone.md']))).toBeNull();
  });

  it('says no number where no line was counted', () => {
    expect(allFileChanges({ files: [photo], missing: [], added: 0, removed: 0, countedAt: COUNTED })).toEqual({ files: [photo], added: null, removed: null, countedAt: COUNTED });
  });

  it('lists a file once, though the run named it by two paths', () => {
    const twice = allFileChanges(counted([plan, { ...plan, path: '/General/Plan.md' }]))!;
    expect(twice.files).toHaveLength(1);
    expect(twice).toMatchObject({ added: 12, removed: 3 });
  });
});

describe('fileChangesFor', () => {
  it('lists only files in folders the reader can open, and adds up those alone', () => {
    expect(fileChangesFor(counted([plan, q4]), owner, HOME, CAUGHT_UP)).toEqual({ files: [plan, q4], added: 52, removed: 10, countedAt: COUNTED });
    const shown = fileChangesFor(counted([plan, q4, photo]), member, HOME, CAUGHT_UP);
    expect(shown).toEqual({ files: [plan, photo], added: 12, removed: 3, countedAt: COUNTED });
    expect(JSON.stringify(shown)).not.toMatch(/Finance|q4|:40|:52/);
  });

  it('answers the same for a run with nothing for this reader as for one that is not counted', () => {
    expect(fileChangesFor(counted([q4]), member, HOME, CAUGHT_UP)).toBeNull();
    expect(fileChangesFor(counted([], ['/Finance/gone.md']), member, HOME, CAUGHT_UP)).toBeNull();
    // Only an uncountable file is theirs: no number comes from the one that isn't.
    expect(fileChangesFor(counted([photo, q4]), member, HOME, CAUGHT_UP)).toMatchObject({ files: [photo], added: null, removed: null });
  });

  it('goes by where a file is now: out of reach it drops out, gone too, back it counts again', () => {
    const moved = at([plan, '/Finance/plan.md', FINANCE]);
    expect(fileChangesFor(counted([plan]), member, moved, CAUGHT_UP)).toBeNull();
    // Where the index has it counts, late or not.
    expect(fileChangesFor(counted([plan]), member, moved, LATE)).toBeNull();
    expect(fileChangesFor(counted([plan]), owner, moved, CAUGHT_UP)).toMatchObject({ files: [plan] });
    // Deleted, or in someone's Private: the index doesn't have it.
    expect(fileChangesFor(counted([plan]), owner, new Map(), CAUGHT_UP)).toBeNull();
  });

  it('keeps the path the run gave when its folder is open to the reader, else says where the file is now', () => {
    const renamed = at([plan, '/General/Plan for spring.md', GENERAL]);
    expect(fileChangesFor(counted([plan]), member, renamed, CAUGHT_UP)!.files[0]!.path).toBe('/General/plan.md');
    // The team folder has another name since: the same file, by its path now.
    const old = { ...plan, path: '/Everyone/plan.md' };
    expect(fileChangesFor(counted([old]), member, at([old, '/General/plan.md', GENERAL]), CAUGHT_UP)!.files).toEqual([{ ...old, path: '/General/plan.md' }]);
    // Moved here from a folder they can't open: never named by that one.
    const came = fileChangesFor(counted([q4]), member, at([q4, '/General/Q4 summary.md', GENERAL]), CAUGHT_UP);
    expect(came).toEqual({ files: [{ ...q4, path: '/General/Q4 summary.md' }], added: 40, removed: 7, countedAt: COUNTED });
  });

  it("goes by a file's path only while the index is late", () => {
    expect(fileChangesFor(counted([plan, q4]), member, new Map(), LATE)).toMatchObject({ files: [plan], added: 12, removed: 3 });
    expect(fileChangesFor(counted([plan, q4]), member, new Map(), CAUGHT_UP)).toBeNull();
    // Never by a path in no folder of today's teams.
    expect(fileChangesFor(counted([{ ...plan, path: '/Private/plan.md' }]), owner, new Map(), LATE)).toBeNull();
  });
});

describe('readFileChanges', () => {
  const WORKSPACE = id(50);
  const NOW = Date.parse(COUNTED) + 5_000;
  /** The database: what the index's state says, and the files it has. */
  const database = (state: Array<{ seq: string | null; done: unknown }>, files: Array<{ node_id: string; root_id: string; path: string }> = []) =>
    vi.fn(async (sql: string, _params: unknown[]) => (sql.includes('"search_state"') ? state : files));
  const run = { ...counted([plan, q4]), cursor: 42 };
  const read = (query: ReturnType<typeof database>, changes: RunFileChanges | null = run, at = NOW) => readFileChanges(query, WORKSPACE, changes, member, at);

  it('asks how far the index is, then once where the files are', async () => {
    const query = database([{ seq: '42', done: [] }], [{ node_id: plan.nodeId, root_id: GENERAL, path: plan.path }]);
    expect(await read(query)).toMatchObject({ files: [plan] });
    expect(query.mock.calls.map(([, params]) => params)).toEqual([[WORKSPACE], [[plan.nodeId, q4.nodeId], WORKSPACE]]);
    // An older run's files are all known: one question. One that isn't counted: none.
    query.mockClear();
    expect(await read(query, run, Date.parse(COUNTED) + INDEXED_WITHIN_MS)).toMatchObject({ files: [plan] });
    expect(query).toHaveBeenCalledTimes(1);
    query.mockClear();
    expect(await read(query, null)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it("lists a file the index doesn't have only while the index isn't as far as the count, and ten minutes at most", async () => {
    for (const late of [[], [{ seq: null, done: [] }], [{ seq: '41', done: [[43, 50]] }], [{ seq: null, done: [[1, 41]] }]]) {
      expect(await read(database(late)), JSON.stringify(late)).toMatchObject({ files: [plan], added: 12 });
      expect(await read(database(late), run, Date.parse(COUNTED) + INDEXED_WITHIN_MS)).toBeNull();
    }
    // As far as the count or past it: a file it doesn't have was deleted, or is in someone's Private.
    for (const there of [{ seq: '42', done: [] }, { seq: '77', done: [] }, { seq: null, done: [[1, 42]] }, { seq: '3', done: [[5, 60]] }]) {
      expect(await read(database([there])), JSON.stringify(there)).toBeNull();
    }
    // A count that doesn't say how far the workspace was speaks for no file.
    const query = database([]);
    expect(await read(query, counted([plan]))).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });
});
