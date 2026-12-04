import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import { GithubToolsService } from '../github-tools.service.js';

const actor = { userId: 'u-1', name: 'Alex Morgan', email: 'alex@acme.example' } as Actor;
const mount = { id: 'm-1', workspaceId: 'w-1', path: '/Engineering/site', repo: 'acme/site', defaultBranch: 'main', installationId: 'i-1' };

/** A conversation's branch row, as the fakes keep it. */
interface Row {
  id: string;
  workspaceId: string;
  mountId: string;
  taskId: string | null;
  chatId: string | null;
  branch: string;
  prNumber: number | null;
  startedBy: string | null;
  mount?: typeof mount;
}

function service(options: { branches?: string[]; open?: { number: number; url: string } | null; rows?: Row[]; role?: string } = {}) {
  const opened: Array<{ body: string; head: string; base: string; title: string }> = [];
  const linked: Array<{ mountId: string; branch: string; number: number; opened: boolean }> = [];
  const watched: Array<{ id: string; on: boolean }> = [];
  const rows = (options.rows ?? []).map((row) => ({ ...row, mount }));
  const matches = (row: Row, where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value);
  const branches = {
    findOneBy: async (where: Record<string, unknown>) => rows.find((row) => matches(row, where)) ?? null,
    find: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matches(row, where)),
  };
  const conversationBranches = {
    linkOpenedByTool: async (mountId: string, branch: string, pull: { number: number }, isNew: boolean) => {
      linked.push({ mountId, branch, number: pull.number, opened: isNew });
    },
    setWatch: async (row: Row, on: boolean) => {
      watched.push({ id: row.id, on });
      return { on, stoppedReason: on ? null : 'turned_off', wakes: 0, note: null };
    },
  };
  const dataSource = { query: async () => [{ role: options.role ?? 'member', chat_owner: null }] };
  const comments: string[] = [];
  const provider = {
    branchExists: async (_link: unknown, _repo: string, branch: string) => (options.branches ?? ['otterflo/ENG-7-fix', 'feature']).includes(branch),
    openPullFrom: async () => options.open ?? null,
    openPull: async (_link: unknown, _repo: string, input: { body: string; head: string; base: string; title: string }) => {
      opened.push(input);
      return { number: 12, url: 'https://github.com/acme/site/pull/12' };
    },
    comment: async (_link: unknown, _repo: string, _number: number, body: string) => {
      comments.push(body);
    },
    checks: async () => [{ name: 'test', status: 'completed', conclusion: 'success', url: null }],
  };
  const installations = {
    requireConfigured: async () => undefined,
    forWorkspace: async () => ({ installationId: 'i-1', workspaceId: 'w-1' }),
    connected: () => true,
  };
  const mounts = { list: async (_actor: Actor, _ws: string, teamId?: string) => (teamId === 'sales' ? [] : [mount]), forWorkspace: async () => [mount] };
  const reads = { pulls: async () => [] };
  const tools = new GithubToolsService(
    provider as never,
    installations as never,
    mounts as never,
    reads as never,
    conversationBranches as never,
    branches as never,
    dataSource as never,
  );
  return { tools, opened, comments, linked, watched };
}

const TASK_ROW: Row = { id: 'b-1', workspaceId: 'w-1', mountId: 'm-1', taskId: 'ENG-7', chatId: null, branch: 'otterflo/ENG-7-fix', prNumber: 12, startedBy: 'u-1' };
const CHAT_ROW: Row = { id: 'b-2', workspaceId: 'w-1', mountId: 'm-1', taskId: null, chatId: 'c-1', branch: 'otterflo/chat-4f0e2a77-tidy', prNumber: 14, startedBy: 'u-2' };

const caller = (extra: { run?: Partial<Run>; team?: string } = {}) => ({
  actor,
  workspaceId: 'w-1',
  agent: { id: 'claude-code', name: 'Claude Code' },
  device: 'Alex’s Mac',
  run: extra.run ? async () => extra.run as Run : null,
  team: async () => (extra.team ? { id: extra.team, name: 'Sales', key: 'SAL', rootId: 'r-1' } : null),
});

describe('the GitHub tools', () => {
  it('opens a pull request as the App, with a footer naming the agent and the person', async () => {
    const { tools, opened } = service();
    expect(await tools.for(caller()).openPull({ repo: 'Acme/Site', branch: 'feature', title: 'Faster pages', body: 'It caches.' })).toEqual({
      number: 12,
      url: 'https://github.com/acme/site/pull/12',
    });
    expect(opened[0]).toMatchObject({ head: 'feature', base: 'main', title: 'Faster pages' });
    expect(opened[0]!.body).toBe('It caches.\n\n---\nOpened by Claude Code on Alex’s Mac for Alex Morgan, through Otterflo.');
  });

  it('refuses the default branch, a branch not on GitHub, and another task branch for a task run', async () => {
    const { tools } = service();
    await expect(tools.for(caller()).openPull({ path: '/Engineering/site/src', branch: 'main', title: 'x' })).rejects.toThrow(/default branch/);
    await expect(tools.for(caller()).openPull({ repo: 'acme/site', branch: 'not-pushed', title: 'x' })).rejects.toThrow(/push it first/);
    const run = { kind: 'task', taskId: 'ENG-8' } as Partial<Run>;
    await expect(tools.for(caller({ run })).openPull({ repo: 'acme/site', branch: 'otterflo/ENG-7-fix', title: 'x' })).rejects.toThrow(/own task's branch only/);
  });

  it('answers the pull request already open from a branch', async () => {
    const { tools, opened } = service({ open: { number: 3, url: 'https://github.com/acme/site/pull/3' } });
    expect(await tools.for(caller()).openPull({ repo: 'acme/site', branch: 'feature', title: 'x' })).toEqual({ number: 3, url: 'https://github.com/acme/site/pull/3', alreadyOpen: true });
    expect(opened).toEqual([]);
  });

  it("keeps to the repos in folders the caller can open, a task run's team's only", async () => {
    const { tools } = service();
    await expect(tools.for(caller({ team: 'sales' })).checks({ repo: 'acme/site', ref: 'main' })).rejects.toThrow("acme/site isn't a repo in a folder you can open.");
    expect(await tools.for(caller()).checks({ repo: 'acme/site', ref: 'main' })).toMatchObject({ checks: [{ name: 'test', conclusion: 'success' }] });
  });

  it("links a pull request it opens to its conversation's branch, watched; one open already is linked, not watched anew", async () => {
    const fresh = service({ rows: [TASK_ROW] });
    await fresh.tools.for(caller({ run: { kind: 'task', taskId: 'ENG-7', workspaceId: 'w-1' } })).openPull({ repo: 'acme/site', branch: 'otterflo/ENG-7-fix', title: 'Fix' });
    expect(fresh.linked).toEqual([{ mountId: 'm-1', branch: 'otterflo/ENG-7-fix', number: 12, opened: true }]);
    const already = service({ open: { number: 3, url: 'https://github.com/acme/site/pull/3' } });
    await already.tools.for(caller()).openPull({ repo: 'acme/site', branch: 'feature', title: 'x' });
    expect(already.linked).toEqual([{ mountId: 'm-1', branch: 'feature', number: 3, opened: false }]);
  });

  it("knows a run's own conversation's branch: open_pull_request runs there with no rule set", async () => {
    const { tools } = service({ rows: [TASK_ROW, CHAT_ROW] });
    const taskRun = { kind: 'task', taskId: 'eng-7', chatId: null, workspaceId: 'w-1' } as Run;
    const chatRun = { kind: 'chat', taskId: null, chatId: 'c-1', workspaceId: 'w-1' } as Run;
    expect(await tools.isOwnBranch(taskRun, { repo: 'Acme/Site', branch: 'otterflo/ENG-7-fix' })).toBe(true);
    expect(await tools.isOwnBranch(taskRun, { path: '/Engineering/site/src', branch: 'otterflo/ENG-7-fix' })).toBe(true);
    expect(await tools.isOwnBranch(taskRun, { repo: 'acme/site', branch: 'otterflo/chat-4f0e2a77-tidy' })).toBe(false);
    expect(await tools.isOwnBranch(chatRun, { repo: 'acme/site', branch: 'otterflo/chat-4f0e2a77-tidy' })).toBe(true);
    expect(await tools.isOwnBranch(chatRun, { repo: 'acme/other', branch: 'otterflo/chat-4f0e2a77-tidy' })).toBe(false);
    expect(await tools.isOwnBranch(chatRun, { repo: 'acme/site', branch: 'feature' })).toBe(false);
  });

  it("turns watching of its own conversation's pull request on or off, and nobody else's", async () => {
    const { tools, watched } = service({ rows: [TASK_ROW, CHAT_ROW] });
    const chatRun = { kind: 'chat', chatId: 'c-1', workspaceId: 'w-1' } as Partial<Run>;
    expect(await tools.for(caller({ run: chatRun })).watch({ repo: 'acme/site', number: 14, on: false })).toEqual({
      repo: 'acme/site',
      number: 14,
      branch: 'otterflo/chat-4f0e2a77-tidy',
      watch: { on: false, stoppedReason: 'turned_off', wakes: 0, note: null },
    });
    await expect(tools.for(caller({ run: chatRun })).watch({ repo: 'acme/site', number: 12, on: false })).rejects.toThrow(/your own only/);
    await expect(tools.for(caller()).watch({ repo: 'acme/site', number: 99, on: true })).rejects.toThrow(/nothing to watch/);
    // A person's own agent (no run): the branch's person, or an owner or admin.
    expect(await tools.for(caller()).watch({ repo: 'acme/site', number: 12, on: true })).toMatchObject({ watch: { on: true } });
    await expect(tools.for(caller()).watch({ repo: 'acme/site', number: 14, on: true })).rejects.toThrow(/isn't yours to watch/);
    expect(watched).toEqual([
      { id: 'b-2', on: false },
      { id: 'b-1', on: true },
    ]);
  });

  it('comments as the App with the footer', async () => {
    const { tools, comments } = service();
    expect(await tools.for(caller()).comment({ repo: 'acme/site', number: 12, body: 'Fixed the test.' })).toEqual({ repo: 'acme/site', number: 12, commented: true });
    expect(comments[0]).toBe('Fixed the test.\n\n---\nBy Claude Code on Alex’s Mac for Alex Morgan, through Otterflo.');
  });
});
