import { describe, expect, it } from 'vitest';
import { limitWrites, narrowGrants } from '../../../tokens/services/storage-access.service.js';
import { type RootGrants, rootGrants } from '../../../tokens/lib/access-token.js';
import { chatMapScope } from '../../../workspace-map/lib/chat-scope.js';
import { allows, helperAccounts, helperNarrowing, leadReads, mountsView, narrowingOf, runTokenOptions, teamNarrowing } from '../run-storage.js';

const GENERAL = '00000000-0000-4000-8000-0000000000a1';
const MARKETING = '00000000-0000-4000-8000-0000000000a2';
const FINANCE = '00000000-0000-4000-8000-0000000000a3';

/** What StorageAccessService.issue mints with the options, from the person's grants. */
function minted(grants: RootGrants, options: ReturnType<typeof runTokenOptions>): RootGrants {
  const granted = options.onlyRoots ? narrowGrants(grants, options.onlyRoots) : grants;
  return limitWrites(granted, options.writeRoots);
}

const member = rootGrants('member', [GENERAL, MARKETING, FINANCE]);
const owner = rootGrants('owner', []);

describe("a run's storage token", () => {
  it('for a task run reads every root its person can open and writes its folder’s root only', () => {
    const options = runTokenOptions({ kind: 'task' }, { taskRoot: MARKETING });
    expect(minted(member, options)).toEqual({
      [GENERAL]: ['list', 'read'],
      [MARKETING]: ['list', 'read', 'write'],
      [FINANCE]: ['list', 'read'],
    });
    expect(minted(owner, options)).toEqual({ '*': ['list', 'read'], [MARKETING]: ['list', 'read', 'write'] });
    // Without write in the folder's root, it writes nowhere.
    expect(minted({ [MARKETING]: ['list', 'read'] }, options)).toEqual({ [MARKETING]: ['list', 'read'] });
  });

  it("for a task run reads only what every member of its team can open, its folder's root always among them", () => {
    // Marketing's members: Alex (the run's person, who opens every folder), Sam (General and
    // Marketing) and Dana (General, Marketing and Finance). Sam can't open Finance.
    const narrowing = teamNarrowing('u-alex', [
      { userId: 'u-alex', access: { all: true, roots: new Set() } },
      { userId: 'u-sam', access: { all: false, roots: new Set([GENERAL, MARKETING]) } },
      { userId: 'u-dana', access: { all: false, roots: new Set([GENERAL, MARKETING, FINANCE]) } },
    ]);
    expect(narrowing).toEqual({ shared: true, roots: [GENERAL, MARKETING].sort() });
    const options = runTokenOptions({ kind: 'task' }, { taskRoot: MARKETING, narrowing });
    expect(minted(owner, options)).toEqual({ [GENERAL]: ['list', 'read'], [MARKETING]: ['list', 'read', 'write'] });
    expect(minted(member, options)).toEqual({ [GENERAL]: ['list', 'read'], [MARKETING]: ['list', 'read', 'write'] });
    // A narrowing that misses the task's folder (it moved since) still reaches the folder.
    const moved = runTokenOptions({ kind: 'task' }, { taskRoot: FINANCE, narrowing });
    expect(moved.onlyRoots).toEqual([GENERAL, MARKETING, FINANCE].sort());
    expect(minted(member, moved)).toEqual({ [GENERAL]: ['list', 'read'], [MARKETING]: ['list', 'read'], [FINANCE]: ['list', 'read', 'write'] });
  });

  it('for a task run in a team of its person, owners and admins, narrows nothing', () => {
    expect(teamNarrowing('u-sam', [{ userId: 'u-sam', access: { all: false, roots: new Set([GENERAL, MARKETING]) } }])).toEqual({ shared: false, roots: null });
    // The run's person narrows nothing whether or not they are among the members: their own access is the ceiling.
    expect(teamNarrowing('u-sam', [])).toEqual({ shared: false, roots: null });
    const narrowing = teamNarrowing('u-sam', [
      { userId: 'u-sam', access: { all: false, roots: new Set([GENERAL, MARKETING]) } },
      { userId: 'u-alex', access: { all: true, roots: new Set() } },
    ]);
    expect(narrowing).toEqual({ shared: true, roots: null });
    expect(minted(member, runTokenOptions({ kind: 'task' }, { taskRoot: MARKETING, narrowing }))).toEqual({
      [GENERAL]: ['list', 'read'],
      [MARKETING]: ['list', 'read', 'write'],
      [FINANCE]: ['list', 'read'],
    });
  });

  it('for a task run in a folder no team owns, reads that folder only', () => {
    const options = runTokenOptions({ kind: 'task' }, { taskRoot: MARKETING, narrowing: { shared: false, roots: [] } });
    expect(minted(owner, options)).toEqual({ [MARKETING]: ['list', 'read', 'write'] });
  });

  it("for a routine lane's run, reads and writes its lane's folder alone, whoever its person is", () => {
    // TaskRunsService saves a lane run's narrowing as its folder's root when it makes the run
    // (contracts/routines.md, "What a lane's run reaches"): General and the other lanes are out.
    const lane = { shared: true, roots: [MARKETING] };
    const options = runTokenOptions({ kind: 'task' }, { taskRoot: MARKETING, narrowing: lane });
    expect(options).toEqual({ onlyRoots: [MARKETING], writeRoots: [MARKETING] });
    expect(minted(owner, options)).toEqual({ [MARKETING]: ['list', 'read', 'write'] });
    expect(minted(member, options)).toEqual({ [MARKETING]: ['list', 'read', 'write'] });
    expect(allows(minted(owner, options), FINANCE, 'read')).toBe(false);
    expect(allows(minted(owner, options), GENERAL, 'read')).toBe(false);
  });

  it('for a chat only its person reads, reads every root they can open and writes nothing', () => {
    const narrowing = narrowingOf(chatMapScope('u-alex', [{ userId: 'u-alex', access: { all: false, roots: new Set([GENERAL, MARKETING, FINANCE]) } }]));
    expect(narrowing).toEqual({ shared: false, roots: null });
    const options = runTokenOptions({ kind: 'chat' }, { narrowing });
    expect(minted(member, options)).toEqual({ [GENERAL]: ['list', 'read'], [MARKETING]: ['list', 'read'], [FINANCE]: ['list', 'read'] });
    expect(minted(owner, options)).toEqual({ '*': ['list', 'read'] });
  });

  it('for a chat already shared, reads only what every reader could open then, of what its person can', () => {
    const narrowing = narrowingOf(
      chatMapScope('u-alex', [
        { userId: 'u-alex', access: { all: true, roots: new Set() } },
        { userId: 'u-sam', access: { all: false, roots: new Set([GENERAL, MARKETING]) } },
        { userId: 'u-dana', access: { all: false, roots: new Set([GENERAL, MARKETING, FINANCE]) } },
      ]),
    );
    expect(narrowing).toEqual({ shared: true, roots: [GENERAL, MARKETING].sort() });
    const options = runTokenOptions({ kind: 'chat' }, { narrowing });
    expect(minted(owner, options)).toEqual({ [GENERAL]: ['list', 'read'], [MARKETING]: ['list', 'read'] });
    // The person lost Marketing since: it is gone from the next token.
    expect(minted(rootGrants('member', [GENERAL, FINANCE]), options)).toEqual({ [GENERAL]: ['list', 'read'] });
  });

  it('for a chat shared only with owners and admins, narrows nothing', () => {
    const narrowing = narrowingOf(
      chatMapScope('u-alex', [
        { userId: 'u-alex', access: { all: false, roots: new Set([GENERAL]) } },
        { userId: 'u-sam', access: { all: true, roots: new Set() } },
      ]),
    );
    expect(narrowing).toEqual({ shared: true, roots: null });
    expect(minted(member, runTokenOptions({ kind: 'chat' }, { narrowing }))).toEqual({
      [GENERAL]: ['list', 'read'],
      [MARKETING]: ['list', 'read'],
      [FINANCE]: ['list', 'read'],
    });
  });

  it('tells whether grants reach a root', () => {
    expect(allows({ '*': ['list', 'read'] }, FINANCE, 'read')).toBe(true);
    expect(allows({ [GENERAL]: ['list'] }, GENERAL, 'read')).toBe(false);
    expect(allows({ [GENERAL]: ['list', 'read'] }, FINANCE, 'read')).toBe(false);
  });
});

const SALES = '00000000-0000-4000-8000-0000000000a4';

describe("a helper's storage token (a task run its lead started)", () => {
  // Sales: Alex (the run's person, an owner), Sam (General and Sales) and Dana (General, Sales and Finance).
  const salesTeam = teamNarrowing('u-alex', [
    { userId: 'u-alex', access: { all: true, roots: new Set() } },
    { userId: 'u-sam', access: { all: false, roots: new Set([GENERAL, SALES]) } },
    { userId: 'u-dana', access: { all: false, roots: new Set([GENERAL, SALES, FINANCE]) } },
  ]);

  it("reads only the roots in both narrowings: its team's and what its lead may read", () => {
    expect(salesTeam).toEqual({ shared: true, roots: [GENERAL, SALES].sort() });
    // A chat lead shared with readers who open General and Marketing only.
    const lead = leadReads({ shared: true, roots: [GENERAL, MARKETING] }, null);
    const narrowing = helperNarrowing(salesTeam, lead);
    expect(narrowing).toEqual({ shared: true, roots: [GENERAL] });
    // Its own task's folder stays readable and writable: it works there.
    const options = runTokenOptions({ kind: 'task' }, { taskRoot: SALES, narrowing });
    expect(minted(owner, options)).toEqual({ [GENERAL]: ['list', 'read'], [SALES]: ['list', 'read', 'write'] });
    expect(minted(rootGrants('member', [GENERAL, SALES, FINANCE, MARKETING]), options)).toEqual({ [GENERAL]: ['list', 'read'], [SALES]: ['list', 'read', 'write'] });
  });

  it("keeps to its team's narrowing under a lead narrowed to nothing, and to its lead's under a team narrowed to nothing", () => {
    // A private chat's lead reads every root its person can open.
    expect(leadReads({ shared: false, roots: null }, null)).toBeNull();
    expect(helperNarrowing(salesTeam, null)).toEqual(salesTeam);
    // A team of owners and admins narrows nothing; a task lead's own folder is one it reads.
    const lead = leadReads({ shared: true, roots: [GENERAL] }, MARKETING);
    expect(lead).toEqual([GENERAL, MARKETING].sort());
    expect(helperNarrowing({ shared: true, roots: null }, lead)).toEqual({ shared: true, roots: [GENERAL, MARKETING].sort() });
    // A lead that reads nothing known (its task's file gone, or the lead gone) leaves the helper its own folder alone.
    const none = helperNarrowing(salesTeam, []);
    expect(none).toEqual({ shared: true, roots: [] });
    expect(minted(owner, runTokenOptions({ kind: 'task' }, { taskRoot: SALES, narrowing: none }))).toEqual({ [SALES]: ['list', 'read', 'write'] });
  });

  it("uses only the app accounts in both sets: its team's and its lead's usable ones", () => {
    expect(helperAccounts(['acc-slack', 'acc-sales-mail', 'acc-stripe'], ['acc-stripe', 'acc-slack', 'acc-sam-gmail'])).toEqual(['acc-slack', 'acc-stripe']);
    expect(helperAccounts(['acc-slack'], [])).toEqual([]);
    expect(helperAccounts([], ['acc-slack'])).toEqual([]);
  });
});

describe("a remote runner's tokens", () => {
  const runner = (kind: string | null, serves: unknown, personalUserId: string | null = null, revokedAt: Date | null = null) => ({ kind, personalUserId, serves, revokedAt });
  const ALEX = '6f1c3d20-0000-4000-8000-000000000001';

  it("grow to the view's only while a server or a team server says it mounts the view", () => {
    expect(mountsView(runner('server', { view: true, sessions: true }, ALEX))).toBe(true);
    expect(mountsView(runner('workspace', { view: true }))).toBe(true);
    expect(mountsView(runner(null, { view: true }))).toBe(true);
    expect(mountsView(runner('server', { view: false }, ALEX))).toBe(false);
    expect(mountsView(runner('server', { sessions: true }, ALEX))).toBe(false);
    expect(mountsView(runner('server', { view: 'fuse' }, ALEX))).toBe(false);
    expect(mountsView(runner('server', null, ALEX))).toBe(false);
  });

  it("never grow on a Mac or a runner that was removed", () => {
    expect(mountsView(runner('mac', { view: true }, ALEX))).toBe(false);
    expect(mountsView(runner(null, { view: true }, ALEX))).toBe(false);
    expect(mountsView(runner('workspace', { view: true }, null, new Date()))).toBe(false);
    expect(mountsView(null)).toBe(false);
  });
});
