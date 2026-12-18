import { afterEach, describe, expect, it } from 'vitest';
import { type GithubProvider, ProviderError } from '../../lib/github-provider.js';
import { GithubConflictsService } from '../github-conflicts.service.js';

type Row = { id: string; workspaceId: string; watch: boolean; prState: string; prNumber: number | null; watchConflict: string | null; mount: { repo: string; installationId: string } };

function setup(states: Array<string | null | Error>) {
  const row: Row = { id: 'b-1', workspaceId: 'ws-1', watch: true, prState: 'open', prNumber: 14, watchConflict: null, mount: { repo: 'acme/app', installationId: '9001' } };
  const updates: object[] = [];
  const noted: object[] = [];
  const reads: number[] = [];
  const branches = {
    find: async () => [{ id: row.id, prNumber: row.prNumber }],
    findOne: async () => row,
    update: async (_where: object, change: Partial<Row>) => {
      updates.push(change);
      Object.assign(row, change);
    },
  };
  const provider = {
    pull: async (_link: unknown, _repo: string, number: number) => {
      reads.push(number);
      const state = states.shift() ?? 'clean';
      if (state instanceof Error) throw state;
      return { headSha: 'b'.repeat(40), baseRef: 'main', mergeableState: state };
    },
    merge: async () => ({ merged: false, sha: null, message: '' }),
  } as unknown as GithubProvider;
  const installation = { installationId: '9001', workspaceId: 'ws-1', suspendedAt: null };
  const installations = { forWorkspace: async () => installation, connected: (found: typeof installation | null, id: string) => !!found && found.installationId === id && !found.suspendedAt };
  const watch = { note: async (_id: string, events: object[]) => (noted.push(...events), true) };
  const service = new GithubConflictsService(branches as never, provider, installations as never, watch as never);
  service.delays = [5, 5, 5];
  return { service, row, noted, reads, updates };
}

let made: GithubConflictsService[] = [];
afterEach(() => {
  for (const service of made) service.onModuleDestroy();
  made = [];
});

describe('conflicts with a watched pull request’s base', () => {
  it("reads again while GitHub says unknown (or can't be reached), then wakes once on dirty", async () => {
    const { service, noted, reads } = setup(['unknown', new ProviderError(0, 'away'), 'dirty']);
    made.push(service);
    expect(await service.baseMoved({ id: 'mount-1' }, 'main', 'c'.repeat(40))).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads).toEqual([14, 14, 14]);
    expect(noted).toEqual([{ kind: 'conflict', at: expect.any(String), baseBranch: 'main', headSha: 'b'.repeat(40) }]);
  });

  it('stops reading once GitHub has an answer that isn’t a conflict, and gives up after the last delay', async () => {
    const clean = setup(['clean']);
    made.push(clean.service);
    expect(await clean.service.read(['b-1'], 'c'.repeat(40), 0)).toEqual([]);
    expect(clean.noted).toEqual([]);
    const unknown = setup(['unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
    made.push(unknown.service);
    await unknown.service.baseMoved({ id: 'mount-1' }, 'main', 'c'.repeat(40));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(unknown.reads).toHaveLength(3);
    expect(unknown.noted).toEqual([]);
  });

  it('notes a conflict once per head and base commit', async () => {
    const { service, row, noted } = setup([]);
    made.push(service);
    expect(await service.noteConflict(row, 'b'.repeat(40), 'c'.repeat(40), 'main')).toBe(true);
    expect(await service.noteConflict(row, 'b'.repeat(40), 'c'.repeat(40), 'main')).toBe(false);
    expect(await service.noteConflict(row, 'b'.repeat(40), 'd'.repeat(40), 'main')).toBe(true);
    expect(noted).toHaveLength(2);
  });
});
