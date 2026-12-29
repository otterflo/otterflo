import { describe, expect, it } from 'vitest';
import { readerFor, type TeamRoot } from '../../../sharing/lib/hidden-parts.js';
import { planPathOf } from '../../../swarms/lib/plan-file.js';
import type { ChatFocus } from '../../../tasks/lib/chat-focus.js';
import type { BranchWork } from '../branch-work.js';
import { chatWork, type FileRun, shownFiles, type WorkReader } from '../chat-work.js';

const CHAT = '4f0e2a77-1111-4111-8111-111111111111';
const ALEX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const team = (n: number, name: string): TeamRoot => ({ id: `00000000-0000-4000-8000-00000000000${n}`, name, key: name.slice(0, 3).toUpperCase(), rootId: `11111111-1111-4111-8111-11111111111${n}` });
const GENERAL = team(1, 'General');
const ENGINEERING = team(2, 'Engineering');
const FINANCE = team(3, 'Finance');
const TEAMS = [GENERAL, ENGINEERING, FINANCE];
const node = (n: number) => `99999999-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (time: string) => new Date(`2026-12-26T${time}:00.000Z`);

/** Sam, who can open General and Engineering, not Finance. */
function reader(patch: Partial<WorkReader> = {}): WorkReader {
  const open = [GENERAL, ENGINEERING];
  return {
    userId: SAM,
    signedIn: true,
    folders: readerFor(TEAMS, { all: false, roots: new Set(open.map((each) => each.rootId)) }),
    teamOfRoot: new Map(open.map((each) => [each.rootId, each.id])),
    files: new Map(),
    ...patch,
  };
}

const run = (patch: Partial<FileRun> = {}): FileRun => ({ startedBy: SAM, createdAt: at('10:00'), counted: null, changedFiles: [], ...patch });

const branch = (patch: Partial<BranchWork> = {}): BranchWork => ({
  id: node(90),
  chatId: CHAT,
  taskId: null,
  branch: 'otterflo/chat-4f0e2a77-rate-limits',
  mountId: node(91),
  repo: 'acme/api',
  name: 'api',
  path: '/Engineering/api',
  nodeId: node(92),
  teamId: ENGINEERING.id,
  readable: true,
  newest: { runId: node(93), at: at('10:05'), reported: true },
  workedAt: at('10:05'),
  counts: { added: 64, removed: 21, files: 3 },
  pullRequest: null,
  ...patch,
});

const PULL = { number: 212, title: 'Add Retry-After to 429 answers', state: 'open' as const, draft: false, url: 'https://github.com/acme/api/pull/212' };
const FOCUS: ChatFocus = { kind: 'project', id: node(70), name: 'Launch', path: '/General/Launch', teamId: GENERAL.id };
const chat = (focus: ChatFocus | null = null) => ({ id: CHAT, focus });

describe('shownFiles', () => {
  it('goes by where each counted file is now, and drops the ones gone or out of reach', () => {
    const counted = { files: [{ nodeId: node(1), added: 12, removed: 3 }, { nodeId: node(2), added: 400, removed: 0 }, { nodeId: node(3), added: null, removed: null }], missing: [] };
    // The first was renamed since, the second isn't among what the reader can open, the third is a picture.
    const files = new Map([
      [node(1), { path: '/General/Pricing v2.md', rootId: GENERAL.rootId }],
      [node(3), { path: '/Engineering/map.png', rootId: ENGINEERING.rootId }],
    ]);
    expect(shownFiles(CHAT, run({ counted, changedFiles: [] }), reader({ files }))).toEqual([
      { path: '/General/Pricing v2.md', nodeId: node(1), teamId: GENERAL.id, added: 12, removed: 3 },
      { path: '/Engineering/map.png', nodeId: node(3), teamId: ENGINEERING.id, added: null, removed: null },
    ]);
  });

  it('goes by the paths the run gave until its files are counted, in folders the reader can open', () => {
    const changedFiles = ['/General/plan.md', '/Finance/Salaries.csv', '/Elsewhere/x.md', '/engineering/notes.md', '/General/plan.md'];
    expect(shownFiles(CHAT, run({ changedFiles }), reader())).toEqual([
      { path: '/General/plan.md', nodeId: null, teamId: GENERAL.id, added: null, removed: null },
      { path: '/engineering/notes.md', nodeId: null, teamId: ENGINEERING.id, added: null, removed: null },
    ]);
  });

  it('leaves out a team file the count missed: it was gone by then', () => {
    expect(shownFiles(CHAT, run({ counted: { files: [], missing: ['/General/deleted.md'] } }), reader())).toEqual([]);
  });

  it("shows Private files to the run's own person, signed in, counted or not", () => {
    const own = [{ path: '/Private/notes.md', nodeId: null, teamId: null, added: null, removed: null }];
    expect(shownFiles(CHAT, run({ changedFiles: ['/Private/notes.md'] }), reader())).toEqual(own);
    expect(shownFiles(CHAT, run({ counted: { files: [], missing: ['/Private/notes.md'] } }), reader())).toEqual(own);
    expect(shownFiles(CHAT, run({ changedFiles: ['/My files/notes.md'] }), reader())).toMatchObject([{ path: '/My files/notes.md' }]);
    // Someone else's run, though the reader can read the chat; and the reader's own key.
    expect(shownFiles(CHAT, run({ startedBy: ALEX, changedFiles: ['/Private/notes.md'] }), reader())).toEqual([]);
    expect(shownFiles(CHAT, run({ changedFiles: ['/Private/notes.md'] }), reader({ signedIn: false }))).toEqual([]);
  });

  it('takes a path for a team folder first, where a team is called Private', () => {
    const taken = team(4, 'Private');
    const folders = readerFor([...TEAMS, taken], { all: false, roots: new Set([GENERAL.rootId]) });
    expect(shownFiles(CHAT, run({ changedFiles: ['/Private/notes.md'] }), reader({ folders }))).toEqual([]);
  });

  it("never takes the chat's own plan for what it changed", () => {
    const plan = planPathOf('Rate limits', CHAT);
    expect(plan).toBe(`/Private/plans/Rate limits (${CHAT}).md`);
    expect(shownFiles(CHAT, run({ changedFiles: [plan, plan.toUpperCase(), '/Private/plans/Q1.md'] }), reader()).map((file) => file.path)).toEqual(['/Private/plans/Q1.md']);
  });

  it('leaves hidden files out, as the tree does', () => {
    const counted = { files: [{ nodeId: node(1), added: 1, removed: 0 }], missing: ['/Private/.cache/a.md'] };
    expect(shownFiles(CHAT, run({ counted }), reader({ files: new Map([[node(1), { path: '/General/.draft.md', rootId: GENERAL.rootId }]]) }))).toEqual([]);
  });
});

describe('chatWork', () => {
  it('says nothing about a chat that changed nothing and has no focus', () => {
    expect(chatWork(chat(), { branches: [], runs: [] }, reader())).toBeNull();
    expect(chatWork(chat(), { branches: [], runs: [run({ changedFiles: ['/Finance/Salaries.csv'] })] }, reader())).toBeNull();
  });

  it('goes by its focus when it changed nothing', () => {
    expect(chatWork(chat(FOCUS), { branches: [], runs: [] }, reader())).toEqual({
      chatId: CHAT,
      about: { kind: 'project', name: 'Launch', path: '/General/Launch', nodeId: node(70), teamId: GENERAL.id, mountId: null, branch: null },
      changes: null,
      pullRequest: null,
    });
  });

  it('is about the repo it worked in, with the whole branch and its pull request', () => {
    expect(chatWork(chat(FOCUS), { branches: [branch({ pullRequest: PULL })], runs: [] }, reader())).toEqual({
      chatId: CHAT,
      about: { kind: 'repo', name: 'api', path: '/Engineering/api', nodeId: node(92), teamId: ENGINEERING.id, mountId: node(91), branch: 'otterflo/chat-4f0e2a77-rate-limits' },
      changes: { added: 64, removed: 21, files: 3 },
      pullRequest: PULL,
    });
  });

  it('counts nothing for a branch as good as its base, or one whose count is out of date', () => {
    for (const counts of [null, { added: 0, removed: 0, files: 0 }]) {
      expect(chatWork(chat(), { branches: [branch({ counts })], runs: [] }, reader())).toMatchObject({ about: { kind: 'repo' }, changes: null });
    }
  });

  it('goes by whichever came last, the repo or a file, and by the repo when one run did both', () => {
    const file = run({ createdAt: at('10:06'), changedFiles: ['/General/plan.md'] });
    const kind = (worked: string, runs: FileRun[]) => chatWork(chat(), { branches: [branch({ workedAt: at(worked) })], runs }, reader())!.about.kind;
    expect(kind('10:05', [file])).toBe('file');
    expect(kind('10:07', [file])).toBe('repo');
    expect(kind('10:06', [file])).toBe('repo');
    // A later run that changed only what the reader can't open says nothing, not even that it was there.
    expect(kind('10:05', [run({ createdAt: at('10:30'), changedFiles: ['/Finance/Salaries.csv'] })])).toBe('repo');
  });

  it('takes the branch it worked on last', () => {
    const branches = [branch({ workedAt: at('09:00') }), branch({ name: 'web', mountId: node(95), workedAt: at('11:00') }), branch({ name: '.dotfiles', path: '/General/.dotfiles', workedAt: at('12:00') })];
    expect(chatWork(chat(), { branches, runs: [] }, reader())!.about).toMatchObject({ name: 'web', mountId: node(95) });
  });

  it('names the file it changed most, and adds up only the files the reader can open', () => {
    const counted = {
      files: [
        { nodeId: node(1), added: 2, removed: 1 },
        { nodeId: node(2), added: 30, removed: 10 },
        { nodeId: node(3), added: null, removed: null },
        { nodeId: node(4), added: 9000, removed: 9000 },
      ],
      missing: ['/Finance/Salaries.csv'],
    };
    const files = new Map([
      [node(1), { path: '/General/a.md', rootId: GENERAL.rootId }],
      [node(2), { path: '/General/Launch/Pricing.md', rootId: GENERAL.rootId }],
      [node(3), { path: '/Engineering/map.png', rootId: ENGINEERING.rootId }],
    ]);
    expect(chatWork(chat(FOCUS), { branches: [], runs: [run({ counted })] }, reader({ files }))).toEqual({
      chatId: CHAT,
      about: { kind: 'file', name: 'Pricing.md', path: '/General/Launch/Pricing.md', nodeId: node(2), teamId: GENERAL.id, mountId: null, branch: null },
      changes: { added: 32, removed: 11, files: 3 },
      pullRequest: null,
    });
  });

  it('counts files without lines until they are counted, and names the first', () => {
    expect(chatWork(chat(), { branches: [], runs: [run({ changedFiles: ['/General/b.md', '/General/a.md'] })] }, reader())).toMatchObject({
      about: { kind: 'file', name: 'b.md' },
      changes: { added: null, removed: null, files: 2 },
    });
  });

  it('goes back to the last run with a file the reader can open, then to the focus', () => {
    const runs = [run({ createdAt: at('12:00'), changedFiles: ['/Finance/Salaries.csv'] }), run({ createdAt: at('11:00'), changedFiles: ['/General/plan.md'] })];
    expect(chatWork(chat(FOCUS), { branches: [], runs }, reader())).toMatchObject({ about: { kind: 'file', name: 'plan.md' }, changes: { files: 1 } });
    expect(chatWork(chat(FOCUS), { branches: [], runs: runs.slice(0, 1) }, reader())).toMatchObject({ about: { kind: 'project', name: 'Launch' }, changes: null });
  });
});
