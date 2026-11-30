import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import { GithubToolsService } from '../github-tools.service.js';

const actor = { userId: 'u-1', name: 'Alex Morgan', email: 'alex@acme.example' } as Actor;
const mount = { id: 'm-1', workspaceId: 'w-1', path: '/Engineering/site', repo: 'acme/site', defaultBranch: 'main', installationId: 'i-1' };

function service(options: { branches?: string[]; open?: { number: number; url: string } | null } = {}) {
  const opened: Array<{ body: string; head: string; base: string; title: string }> = [];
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
  const mounts = { list: async (_actor: Actor, _ws: string, teamId?: string) => (teamId === 'sales' ? [] : [mount]) };
  const reads = { pulls: async () => [] };
  const tools = new GithubToolsService(provider as never, installations as never, mounts as never, reads as never);
  return { tools, opened, comments };
}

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

  it('comments as the App with the footer', async () => {
    const { tools, comments } = service();
    expect(await tools.for(caller()).comment({ repo: 'acme/site', number: 12, body: 'Fixed the test.' })).toEqual({ repo: 'acme/site', number: 12, commented: true });
    expect(comments[0]).toBe('Fixed the test.\n\n---\nBy Claude Code on Alex’s Mac for Alex Morgan, through Otterflo.');
  });
});
