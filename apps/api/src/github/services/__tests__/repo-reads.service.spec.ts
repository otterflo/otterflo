import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { AppError, notFound } from '../../../common/lib/errors.js';
import type { Env } from '../../../config/lib/env.js';
import type { RepoMountDto, TaskBranchDto } from '../../dto/github.dto.js';
import type { MirrorRequest } from '../../lib/git-reads.js';
import { FakeGithubProvider } from '../fake-github.provider.js';
import { RepoReadsService } from '../repo-reads.service.js';

const actor = { userId: 'u-alex' } as Actor;
const mount: RepoMountDto = {
  kind: 'repo',
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId: 'ws-1',
  teamId: 'team-dev',
  path: '/Development/web',
  subpath: 'web',
  name: 'web',
  repo: 'acme/web',
  defaultBranch: 'main',
  installationId: '9001',
  private: true,
  status: 'connected',
  statusReason: null,
  createdBy: null,
  createdAt: new Date(),
  summary: null,
  summarySource: null,
  description: null,
  languages: [],
  readme: null,
  infoAt: null,
};
const TASK_BRANCH = 'otterflo/DEV-1-add-csv-export';
const CHAT_BRANCH = 'otterflo/chat-c0ffee00-tidy-the-styles';
const CHAT_ID = 'c0ffee00-0000-4000-8000-000000000001';

/** A GitHub with acme/web: main, a task's branch with a new and an edited file, and a person's branch with a pull request. */
function github(): FakeGithubProvider {
  const fake = new FakeGithubProvider({ GITHUB_PROVIDER: 'fake', GITHUB_URL: 'https://github.example' } as Env);
  fake.addInstallation('9001');
  fake.addRepo('9001', 'acme/web', {
    language: 'TypeScript',
    files: { 'README.md': '# Web\n', 'src/orders.ts': 'one\ntwo\n', 'src/logo.png': Buffer.from([0x89, 0x50, 0, 1]), 'package.json': '{}\n' },
  });
  fake.pushBranch('acme/web', TASK_BRANCH, { files: { 'src/export/csv.ts': 'export const csv = 1;\n', 'src/orders.ts': 'one\nTWO\nthree\n' }, ahead: 3, author: 'Claude Code' });
  fake.pushBranch('acme/web', 'sam/cart-rounding', { ahead: 1 });
  fake.addPull('acme/web', { title: 'Fix rounding in the cart total', head: 'sam/cart-rounding', author: 'sam-taylor' });
  const csv = fake.addPull('acme/web', { title: 'Add CSV export to orders', head: TASK_BRANCH, author: 'otterflo[bot]' });
  fake.setChecks('acme/web', csv.headSha, [
    { name: 'tests', status: 'completed', conclusion: 'failure', url: 'https://github.example/r/1', completedAt: '2026-11-27T10:00:00Z', summary: '1 failed' },
    { name: 'lint', status: 'completed', conclusion: 'success', url: null },
  ]);
  return fake;
}

interface Options {
  readable?: boolean;
  configured?: boolean;
  connected?: boolean;
  /** A runner's mirror: answers each request, or null (none answered). */
  mirror?: (request: MirrorRequest) => unknown;
  fresh?: boolean;
  /** Who owns the chat whose branch the mount has; the actor by default. */
  chatOwner?: string;
  /** The chat is shared with the actor. */
  shared?: boolean;
  /** The chat's branch reached GitHub. */
  chatPushed?: boolean;
}

function service(fake: FakeGithubProvider, options: Options = {}) {
  const mirrored: MirrorRequest[] = [];
  const queries: string[] = [];
  const dataSource = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes('FROM "github_task_branches"')) {
        return [
          {
            branch: TASK_BRANCH,
            task_id: 'DEV-1',
            created_at: new Date('2026-11-27T08:00:00Z'),
            starter_name: 'Alex Morgan',
            starter_email: 'alex@acme.example',
            agent: { id: 'claude-code', name: 'Claude Code' },
            pr_number: null,
            pr_url: null,
            pr_title: null,
            pr_state: null,
            pr_draft: false,
            head_sha: null,
            merged_at: null,
          },
          // A task's branch whose first push waits for a person: not on GitHub yet.
          { branch: 'otterflo/DEV-2-guest-checkout', task_id: 'DEV-2', created_at: new Date('2026-11-27T09:00:00Z'), starter_name: 'Alex Morgan', starter_email: '', agent: { id: 'claude-code', name: 'Claude Code' }, pr_number: null, pr_url: null, pr_title: null, pr_state: null, pr_draft: false, head_sha: null, merged_at: null },
          // A chat's branch, not pushed yet: its owner's chat (contracts/github.md, "The repo page").
          { branch: CHAT_BRANCH, task_id: null, chat_id: CHAT_ID, chat_title: 'Tidy the styles', chat_owner: options.chatOwner ?? actor.userId, created_at: new Date('2026-11-27T07:00:00Z'), pushed_at: options.chatPushed ? new Date('2026-11-27T07:30:00Z') : null, starter_name: 'Alex Morgan', starter_email: '', agent: { id: 'claude-code', name: 'Claude Code' }, pr_number: null, pr_url: null, pr_title: null, pr_state: null, pr_draft: false, head_sha: null, merged_at: null },
        ];
      }
      if (sql.includes('FROM "chats" c')) return (options.chatOwner ?? actor.userId) === actor.userId || options.shared ? [{ id: CHAT_ID }] : [];
      if (sql.includes('FROM "task_index"')) return [{ task_id: 'DEV-1', title: 'Add CSV export to orders' }, { task_id: 'DEV-2', title: 'Guest checkout' }];
      // Pushes waiting for a person: DEV-2's first, and one more commit on DEV-1's branch, which is on GitHub 3 commits ahead of main.
      if (sql.includes('FROM "approvals"')) return [{ branch: 'otterflo/DEV-2-guest-checkout', commits: '2' }, { branch: TASK_BRANCH, commits: '1' }, { branch: CHAT_BRANCH, commits: '4' }];
      if (sql.includes('FROM "repo_mounts"')) return [{ id: mount.id, workspace_id: 'ws-1', repo: 'acme/web', default_branch: 'main', installation_id: '9001' }];
      return [];
    },
  };
  const mounts = {
    get: async () => {
      if (options.readable === false) throw notFound('Repo not found.');
      return mount;
    },
    taskBranches: async (): Promise<TaskBranchDto[]> => [
      { mountId: mount.id, repo: 'acme/web', path: '/Development/web', branch: TASK_BRANCH, baseBranch: 'main', pushedSha: fake.repos.get('acme/web')!.branches.get(TASK_BRANCH)!.sha, pushedAt: new Date(), pullRequest: null, watch: { on: false, stoppedReason: null, wakes: 0, note: null } },
    ],
  };
  const installation = { installationId: '9001', workspaceId: 'ws-1', suspendedAt: null };
  const installations = {
    requireConfigured: () => {
      if (options.configured === false) throw new AppError('unavailable', "GitHub isn't set up on this server.", 503);
    },
    forWorkspace: async () => (options.connected === false ? null : installation),
    connected: (found: typeof installation | null, id: string) => !!found && found.installationId === id && !found.suspendedAt,
  };
  const mirror = {
    available: async () => !!options.mirror,
    fresh: async () => options.fresh ?? false,
    stale: async () => undefined,
    read: async (request: MirrorRequest) => {
      mirrored.push(request);
      const result = options.mirror?.(request);
      if (result instanceof AppError) throw result;
      return result === null || result === undefined ? null : { result, fetchedAt: new Date().toISOString() };
    },
  };
  const reads = new RepoReadsService(dataSource as never, mounts as never, installations as never, mirror as never, fake);
  return { reads, mirrored, queries };
}

const failure = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof AppError ? { status: error.getStatus(), message: error.message } : error),
  );

describe('the reads of a mounted repo (contracts/github.md, "Reads")', () => {
  describe('from GitHub, when no runner has a mirror', () => {
    it('lists branches: the default, then tasks’ (one not on GitHub yet, waiting for its push), then the others', async () => {
      const fake = github();
      const branches = await service(fake).reads.branches(actor, mount.id);
      expect(branches.map((branch) => branch.name)).toEqual(['main', 'otterflo/DEV-2-guest-checkout', TASK_BRANCH, CHAT_BRANCH, 'sam/cart-rounding']);
      const [main, waiting, task, , sam] = branches;
      expect(main).toMatchObject({ default: true, ahead: 0, behind: 0, task: null, pullRequest: null });
      expect(waiting).toMatchObject({ sha: null, ahead: 2, waitingPush: true, waitingCommits: 2, task: { id: 'DEV-2', title: 'Guest checkout' }, by: { name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' } } });
      // Ahead counts against main; the waiting push holds only what isn't on GitHub yet.
      expect(task).toMatchObject({ ahead: 3, waitingPush: true, waitingCommits: 1, task: { id: 'DEV-1', title: 'Add CSV export to orders' }, pullRequest: { number: 2, state: 'open' } });
      expect(sam).toMatchObject({ ahead: 1, waitingPush: false, waitingCommits: null, task: null, chat: null, by: { name: 'sam-taylor', agent: null }, pullRequest: { number: 1 } });
    });

    it("lists chats' branches beside tasks', the chat's title for its owner alone", async () => {
      const fake = github();
      const mine = (await service(fake).reads.branches(actor, mount.id)).find((branch) => branch.name === CHAT_BRANCH);
      expect(mine).toMatchObject({ sha: null, task: null, chat: { id: CHAT_ID, title: 'Tidy the styles' }, by: { name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' } } });
      const shared = (await service(fake, { chatOwner: 'someone-else', shared: true }).reads.branches(actor, mount.id)).find((branch) => branch.name === CHAT_BRANCH);
      expect(shared?.chat).toEqual({ id: CHAT_ID, title: null });
    });

    it("lists the branch of a chat the caller can't open once GitHub has it, with nothing of the chat", async () => {
      const list = async (fake: FakeGithubProvider, options: Options = {}) => (await service(fake, { chatOwner: 'someone-else', ...options }).reads.branches(actor, mount.id)).find((branch) => branch.name === CHAT_BRANCH);
      // Only in its sandbox, with commits waiting for its person's OK: none of the caller's.
      expect(await list(github())).toBeUndefined();
      // On GitHub, with more waiting.
      const fake = github();
      fake.pushBranch('acme/web', CHAT_BRANCH, { ahead: 1 });
      expect(await list(fake, { chatPushed: true })).toMatchObject({ sha: expect.any(String), ahead: 1, chat: null, task: null, waitingPush: false, waitingCommits: null, by: { name: 'Alex Morgan' } });
      expect((await service(fake, { chatPushed: true }).reads.branches(actor, mount.id)).find((branch) => branch.name === CHAT_BRANCH)).toMatchObject({ chat: { id: CHAT_ID }, waitingPush: true, waitingCommits: 4 });
      // Gone from GitHub since, as after a merge: still listed.
      expect(await list(github(), { chatPushed: true })).toMatchObject({ sha: null, ahead: null, chat: null, waitingPush: false, waitingCommits: null });
    });

    it('lists open pull requests, newest first, with their tasks, who made them and their checks', async () => {
      const pulls = await service(github()).reads.pulls(actor, mount.id);
      expect(pulls).toHaveLength(2);
      expect(pulls[0]).toMatchObject({
        number: 2,
        state: 'open',
        branch: TASK_BRANCH,
        baseBranch: 'main',
        task: { id: 'DEV-1', title: 'Add CSV export to orders' },
        by: { name: 'Alex Morgan', agent: { name: 'Claude Code' } },
        checkSummary: { total: 2, passed: 1, failed: 1, running: 0 },
      });
      expect(pulls[0]!.checks[0]).toEqual({ name: 'tests', status: 'completed', conclusion: 'failure', url: 'https://github.example/r/1', completedAt: '2026-11-27T10:00:00Z', summary: '1 failed' });
      expect(pulls[1]).toMatchObject({ number: 1, by: { name: 'sam-taylor', agent: null }, task: null, checks: [], checkSummary: { total: 0 } });
      expect(await service(github()).reads.pulls(actor, mount.id, 'closed')).toEqual([]);
    });

    it("takes a fork's pull request for nobody's here, whatever its branch is called", async () => {
      const fake = github();
      for (const head of ['main', TASK_BRANCH]) fake.addPull('acme/web', { title: `From ${head}`, head, author: 'drew-ellis', headRepo: 'drew-ellis/web' });
      const { reads } = service(fake);
      const pullOf = new Map((await reads.branches(actor, mount.id)).map((branch) => [branch.name, branch.pullRequest?.number ?? null]));
      expect([pullOf.get('main'), pullOf.get(TASK_BRANCH)]).toEqual([null, 2]);
      const pulls = await reads.pulls(actor, mount.id);
      expect(pulls.map((pull) => [pull.number, pull.by?.name, pull.task?.id ?? null])).toEqual([
        [4, 'drew-ellis', null],
        [3, 'drew-ellis', null],
        [2, 'Alex Morgan', 'DEV-1'],
        [1, 'sam-taylor', null],
      ]);
    });

    it('lists a folder at a branch, folders first, a page at a time, with what the branch changed', async () => {
      const { reads } = service(github());
      const top = await reads.tree(actor, mount.id, {});
      expect(top.ref).toBe('main');
      expect(top.entries.map((entry) => [entry.name, entry.kind, entry.size])).toEqual([
        ['src', 'folder', null],
        ['package.json', 'file', 3],
        ['README.md', 'file', 6],
      ]);
      expect(top.lastCommit).toMatchObject({ message: 'First commit' });
      const src = await reads.tree(actor, mount.id, { ref: TASK_BRANCH, path: 'src', limit: '2' });
      expect(src.entries.map((entry) => [entry.name, entry.change])).toEqual([
        ['export', null],
        ['logo.png', null],
      ]);
      expect(src.total).toBe(3);
      expect(src.nextCursor).toBe('2');
      const rest = await reads.tree(actor, mount.id, { ref: TASK_BRANCH, path: 'src', cursor: src.nextCursor! });
      expect(rest.entries.map((entry) => [entry.name, entry.change])).toEqual([['orders.ts', 'modified']]);
      expect(rest.nextCursor).toBeNull();
    });

    it('reads a file at a branch with the lines it added, and leaves binary files out', async () => {
      const { reads } = service(github());
      expect(await reads.file(actor, mount.id, { ref: TASK_BRANCH, path: 'src/orders.ts' })).toMatchObject({
        ref: TASK_BRANCH,
        path: 'src/orders.ts',
        size: 14,
        binary: false,
        text: 'one\nTWO\nthree\n',
        truncated: false,
        change: 'modified',
        addedLines: [2, 3],
      });
      expect(await reads.file(actor, mount.id, { ref: TASK_BRANCH, path: 'src/export/csv.ts' })).toMatchObject({ change: 'added', addedLines: [1] });
      expect(await reads.file(actor, mount.id, { path: 'src/logo.png' })).toMatchObject({ binary: true, text: null, change: null, addedLines: [] });
    });

    it("says what isn't there, and refuses names that aren't names", async () => {
      const { reads } = service(github());
      expect(await failure(reads.tree(actor, mount.id, { ref: 'nope' }))).toEqual({ status: 404, message: 'acme/web has no branch, tag or commit nope.' });
      expect(await failure(reads.tree(actor, mount.id, { path: 'nowhere' }))).toEqual({ status: 404, message: "nowhere isn't in acme/web at main." });
      expect(await failure(reads.tree(actor, mount.id, { path: 'README.md' }))).toMatchObject({ status: 404 });
      expect(await failure(reads.file(actor, mount.id, { path: 'src' }))).toMatchObject({ status: 404 });
      expect(await failure(reads.tree(actor, mount.id, { ref: '--upload-pack=x' }))).toMatchObject({ status: 400 });
      expect(await failure(reads.tree(actor, mount.id, { path: '../../etc' }))).toMatchObject({ status: 400 });
      expect(await failure(reads.tree(actor, mount.id, { limit: '5000' }))).toMatchObject({ status: 400 });
      expect(await failure(reads.file(actor, mount.id, { path: '' }))).toMatchObject({ status: 400 });
    });

    it("adds commits ahead and checks to a task's branches", async () => {
      const fake = github();
      const sha = fake.repos.get('acme/web')!.branches.get(TASK_BRANCH)!.sha;
      fake.setChecks('acme/web', sha, [{ name: 'tests', status: 'in_progress', conclusion: null, url: null }]);
      const [branch] = await service(fake).reads.taskBranches(actor, 'DEV-1', 'ws-1');
      expect(branch).toMatchObject({ commitsAhead: 3, checks: [{ name: 'tests', status: 'in_progress', conclusion: null, url: null, completedAt: null, summary: null }] });
    });

    it('counts open pull requests for the mounts list, or null when GitHub can’t be read', async () => {
      const fake = github();
      expect((await service(fake).reads.withOpenPullRequests([mount]))[0]!.openPullRequests).toBe(2);
      expect((await service(fake, { connected: false }).reads.withOpenPullRequests([mount]))[0]!.openPullRequests).toBeNull();
    });
  });

  describe('from a runner’s mirror', () => {
    it('reads branches, folders and files from the mirror, never from GitHub’s REST', async () => {
      const fake = github();
      const { reads, mirrored } = service(fake, {
        mirror: (request) => {
          if (request.op === 'branches') return [{ name: 'main', sha: 'a'.repeat(40), date: '2026-11-27T10:00:00Z', author: 'Sam Taylor', ahead: 0, behind: 0 }, { name: TASK_BRANCH, sha: 'b'.repeat(40), date: '2026-11-27T11:00:00Z', author: 'Claude Code', ahead: 4, behind: 1 }];
          if (request.op === 'tree') return { sha: 'a'.repeat(40), lastCommit: { sha: 'a'.repeat(40), message: 'Fix rounding', author: 'Sam Taylor', date: '2026-11-27T10:00:00Z' }, entries: [{ name: 'src', path: 'src', kind: 'folder', size: null, lastCommit: null, change: null }], total: 301 };
          if (request.op === 'file') return { sha: 'b'.repeat(40), size: 4, binary: false, text: 'one\n', truncated: false, change: 'added', addedLines: [1] };
          return null;
        },
      });
      const branches = await reads.branches(actor, mount.id);
      expect(branches.find((branch) => branch.name === TASK_BRANCH)).toMatchObject({ ahead: 4, behind: 1, updatedAt: '2026-11-27T11:00:00Z' });
      const tree = await reads.tree(actor, mount.id, { limit: '1' });
      expect(tree).toMatchObject({ ref: 'main', path: '', total: 301, nextCursor: '1', lastCommit: { message: 'Fix rounding' } });
      expect(await reads.file(actor, mount.id, { ref: TASK_BRANCH, path: 'x.ts' })).toMatchObject({ ref: TASK_BRANCH, path: 'x.ts', text: 'one\n', change: 'added' });
      // Only pull requests (for the branches' links) went to REST.
      expect(fake.reads).toEqual(['listPulls acme/web']);
      // Each request carried the upstream, for the runner to fetch first, and what it reads.
      expect(mirrored.map((request) => request.op)).toEqual(['branches', 'tree', 'file']);
      expect(mirrored[1]).toMatchObject({ workspaceId: 'ws-1', repo: 'acme/web', defaultBranch: 'main', ref: 'main', path: '', offset: 0, limit: 1 });
      expect(mirrored[0]!.upstream).toEqual({ url: 'https://github.example/acme/web.git', authorization: expect.stringMatching(/^Bearer fake-token-/) });
      expect(fake.upstreams.every((upstream) => upstream.access === 'read' && upstream.actingFor === 'u-alex')).toBe(true);
    });

    it('sends no upstream while the mirror is fresh, and goes to REST when no mirror answers', async () => {
      const fake = github();
      const fresh = service(fake, { mirror: () => ({ sha: 'a'.repeat(40), lastCommit: null, entries: [], total: 0 }), fresh: true });
      await fresh.reads.tree(actor, mount.id, {});
      expect(fresh.mirrored[0]!.upstream).toBeUndefined();
      expect(fake.upstreams).toEqual([]);
      const none = service(fake, { mirror: () => null });
      expect((await none.reads.tree(actor, mount.id, {})).entries.length).toBe(3);
      expect(fake.reads).toContain('folder acme/web');
    });

    it("passes on the mirror's 404 for a ref or path that isn't there", async () => {
      const { reads } = service(github(), { mirror: () => notFound("nope isn't in acme/web at main.") });
      expect(await failure(reads.tree(actor, mount.id, { path: 'nope' }))).toEqual({ status: 404, message: "nope isn't in acme/web at main." });
    });
  });

  describe('who can read', () => {
    it("answers 404 for a mount the person can't read, before anything reaches GitHub or a mirror", async () => {
      const fake = github();
      const { reads, mirrored } = service(fake, { readable: false, mirror: () => [] });
      for (const read of [reads.branches(actor, mount.id), reads.pulls(actor, mount.id), reads.tree(actor, mount.id, {}), reads.file(actor, mount.id, { path: 'README.md' })]) {
        expect(await failure(read)).toEqual({ status: 404, message: 'Repo not found.' });
      }
      expect(fake.reads).toEqual([]);
      expect(mirrored).toEqual([]);
    });

    it('answers 503 when GitHub is off, or the link that serves the repo is gone', async () => {
      expect(await failure(service(github(), { configured: false }).reads.tree(actor, mount.id, {}))).toMatchObject({ status: 503 });
      expect(await failure(service(github(), { connected: false }).reads.branches(actor, mount.id))).toEqual({
        status: 503,
        message: "GitHub isn't connected for acme/web right now. An owner or admin installs the App again in Plugins.",
      });
    });
  });
});
