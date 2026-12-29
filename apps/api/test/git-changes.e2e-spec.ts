// What agents changed (contracts/git-changes.md): a turn's report is kept and served in every
// scope, Whole branch reads the snapshot before a push and a runner's mirror after, a push marks
// turns pushed, Undo this turn drops an unpushed turn through the session's next run and reverts a
// pushed one through a real git job, a later change to the same lines makes it a conflict, readers
// without the repo's folder get nothing, and a browser's stream carries `github.*` events. The fake
// provider stands in for GitHub with a real repo on disk; the test plays the runner, its git and
// its mirror (a runner double over Redis, sealed as the runner seals).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classify, parsePatch } from '@otterflo/diff';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deriveSourceKey, open, seal } from '../src/sources/lib/envelope.js';
import { E2E_REDIS_URL } from './setup/test-env.js';
import { eventually, PASSWORD, startTestApp, type TestApp } from './setup/test-app.js';

const AGENTS_TOKEN = 'e2e-agents-service-token';
process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

type Json = Record<string, any>;
const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const INSTALLATION = String(700_000 + Math.floor(Math.random() * 100_000));

/** Git with a fixed author and no user settings. */
function git(dir: string, args: string[], input?: string): string {
  const out = spawnSync('git', ['-c', 'user.name=Otterflo for Alex Morgan', '-c', 'user.email=agents@otterflo.invalid', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', '-c', 'init.defaultBranch=main', ...args], {
    cwd: dir,
    input,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  if (out.status !== 0) throw Object.assign(new Error(`git ${args.join(' ')}: ${out.stderr}`), { status: out.status, stdout: out.stdout });
  return out.stdout.trim();
}

/** A diff as the runner sends its files: git's own text per file, with counts and flags. */
function reportFiles(dir: string, from: string, to: string, path?: string): Json[] {
  const text = git(dir, ['diff', '-M', '--full-index', '--no-color', '--no-ext-diff', '--unified=3', from, to, ...(path ? ['--', path] : [])]);
  if (!text) return [];
  return text
    .split(/(?=^diff --git )/m)
    .filter(Boolean)
    .map((chunk) => {
      const patch = chunk.endsWith('\n') ? chunk : `${chunk}\n`;
      const [file] = parsePatch(patch);
      const kind = classify(file!.path, { additions: file!.additions, deletions: file!.deletions });
      const omitted = file!.binary ? 'binary' : kind.omitted;
      return {
        path: file!.path,
        oldPath: file!.oldPath,
        status: file!.status,
        additions: file!.additions,
        deletions: file!.deletions,
        binary: file!.binary,
        generated: kind.generated,
        omitted,
        oldSha: file!.oldSha,
        newSha: file!.newSha,
        mode: file!.mode,
        patch: omitted ? null : patch,
      };
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

const totals = (files: Json[]) => ({ additions: files.reduce((sum, file) => sum + file.additions, 0), deletions: files.reduce((sum, file) => sum + file.deletions, 0) });

/**
 * The runner's mirror reads and git jobs (contracts/git-changes.md, "Mirror reads added", "Git
 * jobs"), answered from a mirror of the repo on disk.
 */
class RunnerDouble {
  private readonly reader = new Redis(E2E_REDIS_URL);
  private readonly writer = new Redis(E2E_REDIS_URL);
  private readonly key = deriveSourceKey(AGENTS_TOKEN);
  private readonly mirror: string;
  private stopped = false;
  private loop: Promise<void> | null = null;
  readonly jobs: Json[] = [];

  constructor(
    private readonly origin: string,
    private readonly scratch: string,
  ) {
    this.mirror = join(scratch, 'mirror.git');
    git(scratch, ['clone', '-q', '--mirror', origin, this.mirror]);
  }

  async start(): Promise<void> {
    await this.writer.zadd('otterflo:git-readers', Date.now() + 600_000, 'double');
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.writer.zrem('otterflo:git-readers', 'double');
    await this.loop;
    this.reader.disconnect();
    this.writer.disconnect();
  }

  private async run(): Promise<void> {
    // From now on, by id: `$` on every read would miss what came while one was being answered.
    let requests = `${Date.now()}-0`;
    let jobs = requests;
    while (!this.stopped) {
      const read = (await this.reader.xread('BLOCK', 200, 'STREAMS', 'otterflo:git-requests', 'otterflo:git-jobs', requests, jobs)) as Array<[string, Array<[string, string[]]>]> | null;
      for (const [stream, entries] of read ?? []) {
        for (const [entryId, fields] of entries) {
          if (stream === 'otterflo:git-requests') requests = entryId;
          else jobs = entryId;
          const id = fields[fields.indexOf('id') + 1]!;
          const sealed = fields[fields.indexOf('sealed') + 1]!;
          if (stream === 'otterflo:git-requests') await this.answer(id, sealed);
          else await this.job(id, sealed);
        }
      }
    }
  }

  private fetch(): void {
    git(this.mirror, ['fetch', '-q', '--prune', 'origin', '+refs/heads/*:refs/heads/*']);
  }

  private rev(name: string): string {
    return git(this.mirror, ['rev-parse', '--verify', `${name}^{commit}`]);
  }

  private async answer(id: string, sealed: string): Promise<void> {
    const request = JSON.parse(open(this.key, `git-request:${id}`, sealed)!.toString('utf8')) as Json;
    let reply: Json;
    try {
      this.fetch();
      if (request.op === 'diff') {
        const base = this.rev(request.base);
        const head = this.rev(request.head);
        const from = request.threeDot === false ? base : git(this.mirror, ['merge-base', base, head]);
        const files = reportFiles(this.mirror, from, head, request.path);
        reply = { ok: true, fetchedAt: null, result: { baseSha: base, headSha: head, mergeBase: request.threeDot === false ? null : from, files, moreFiles: { count: 0, additions: 0, deletions: 0 }, ...totals(files) } };
      } else if (request.op === 'log') {
        const base = this.rev(request.base);
        const head = this.rev(request.head);
        const range = `${base}..${head}`;
        const lines = git(this.mirror, ['log', `-n${request.max ?? 250}`, '--format=%H%x1f%s%x1f%an%x1f%aI%x1f%P', range]);
        const commits = lines
          ? lines.split('\n').map((line) => {
              const [sha, subject, author, date, parents] = line.split('\x1f');
              return { sha, subject, author, date, parents: (parents ?? '').split(' ').filter(Boolean) };
            })
          : [];
        reply = { ok: true, fetchedAt: null, result: { commits, total: Number(git(this.mirror, ['rev-list', '--count', range])) } };
      } else {
        reply = { ok: false, error: { code: 'no_mirror', message: 'The double reads diffs and logs only.' } };
      }
    } catch (error) {
      reply = { ok: false, error: { code: 'not_found', message: (error as Error).message } };
    }
    await this.reply(`otterflo:git-replies:${id}`, `git-reply:${id}`, reply, 60);
  }

  private async job(id: string, sealed: string): Promise<void> {
    const job = JSON.parse(open(this.key, `git-job:${id}`, sealed)!.toString('utf8')) as Json;
    this.jobs.push({ op: job.op, repo: job.repo, branch: job.branch, startSha: job.startSha, endSha: job.endSha, message: job.message, author: job.author, url: job.upstream.url });
    const dir = mkdtempSync(join(this.scratch, 'job-'));
    let result: Json;
    try {
      git(dir, ['clone', '-q', '--branch', job.branch, job.upstream.url, '.']);
      const tip = git(dir, ['rev-parse', 'HEAD']);
      const has = spawnSync('git', ['merge-base', '--is-ancestor', job.endSha, tip], { cwd: dir }).status === 0;
      if (!has) {
        result = { state: 'not_pushed' };
      } else {
        const diff = git(dir, ['diff', '--binary', job.startSha, job.endSha]);
        const applied = spawnSync('git', ['apply', '--3way', '--index', '-R'], { cwd: dir, input: `${diff}\n`, encoding: 'utf8' });
        const conflicts = git(dir, ['diff', '--name-only', '--diff-filter=U']);
        if (applied.status !== 0 || conflicts) {
          // The files git couldn't reverse: those it left unmerged, else every file of the turn.
          result = { state: 'conflict', files: (conflicts || git(dir, ['diff', '--name-only', job.startSha, job.endSha])).split('\n') };
        } else {
          git(dir, ['-c', `user.name=${job.author.name}`, '-c', `user.email=${job.author.email}`, 'commit', '-q', '-m', job.message]);
          git(dir, ['push', '-q', 'origin', `HEAD:refs/heads/${job.branch}`]);
          result = { state: 'done', sha: git(dir, ['rev-parse', 'HEAD']), partial: false };
        }
      }
      await this.reply(`otterflo:git-job-replies:${id}`, `git-job-reply:${id}`, { ok: true, result }, 600);
    } catch (error) {
      await this.reply(`otterflo:git-job-replies:${id}`, `git-job-reply:${id}`, { ok: false, error: { code: 'failed', message: (error as Error).message } }, 600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  private async reply(key: string, aad: string, body: Json, ttl: number): Promise<void> {
    await this.writer.rpush(key, seal(this.key, aad, Buffer.from(JSON.stringify(body), 'utf8')));
    await this.writer.expire(key, ttl);
  }
}

describe('code changes: what agents changed, and Undo this turn (e2e)', () => {
  let t: TestApp;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let sam: Awaited<ReturnType<TestApp['signUp']>>;
  let ws: string;
  let app: Json;
  let scratch: string;
  let origin: string;
  let double: RunnerDouble;
  let undos: import('../src/git-changes/services/git-undos.service.js').GitUndosService;
  let sweep: import('../src/git-changes/services/git-changes-sweep.service.js').GitChangesSweepService;

  const emit = (runId: string, type: string, data: Json = {}) => t.redis.xadd('otterflo:run-events', '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  const internal = (path: string, body: unknown, init: RequestInit = {}) =>
    fetch(`${t.url}/internal/runs${path}`, { method: 'POST', headers: { authorization: `Bearer ${AGENTS_TOKEN}`, 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body), ...init });
  const contextOf = async (runId: string): Promise<Json> => (await (await fetch(`${t.url}/internal/runs/${runId}/context`, { headers: { authorization: `Bearer ${AGENTS_TOKEN}` } })).json()) as Json;
  const finish = async (runId: string) => {
    await emit(runId, 'run.finished', { status: 'finished', summary: 'Done.', usage: ZERO_USAGE, changedFiles: [] });
    await eventually(async () => ((await alex.agent.get(`/v1/runs/${runId}`).expect(200)).body.finishedAt ? true : undefined));
  };
  const chat = async (title: string) => (await alex.agent.post(`/v1/workspaces/${ws}/chats`).send({ title }).expect(201)).body.id as string;
  const send = async (chatId: string, content: string) => (await alex.agent.post(`/v1/chats/${chatId}/messages`).send({ content, agent: { id: 'opencode' } }).expect(201)).body.runId as string;
  const changes = (chatId: string, query: string, who = alex) => who.agent.get(`/v1/chats/${chatId}/branches/${app.id}/changes?${query}`);
  const branchRow = async (chatId: string) => (await t.db.query(`SELECT * FROM github_task_branches WHERE chat_id = $1`, [chatId])).rows[0] as Json;

  /** A checkout of the repo the test's runner works in. */
  const checkout = (name: string) => {
    const dir = join(scratch, name);
    git(scratch, ['clone', '-q', origin, dir]);
    return dir;
  };
  /** One turn's work in a checkout: write files, commit, and the report the runner would send. */
  const turn = (dir: string, branch: string, files: Record<string, string>, message: string) => {
    const start = git(dir, ['rev-parse', 'HEAD']);
    for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', message]);
    const end = git(dir, ['rev-parse', 'HEAD']);
    const changed = reportFiles(dir, start, end);
    const mergeBase = git(dir, ['merge-base', 'origin/main', end]);
    const whole = reportFiles(dir, mergeBase, end);
    const commits = git(dir, ['log', '--reverse', '--format=%H%x1f%s%x1f%an%x1f%aI', `${start}..${end}`])
      .split('\n')
      .map((line) => {
        const [sha, subject, author, date] = line.split('\x1f');
        return { sha, subject, author, date };
      });
    return {
      start,
      end,
      report: {
        mountId: app.id,
        branch,
        baseBranch: 'main',
        startSha: start,
        endSha: end,
        startClean: true,
        endClean: true,
        commits,
        commitCount: commits.length,
        files: changed,
        moreFiles: { count: 0, additions: 0, deletions: 0 },
        ...totals(changed),
        snapshot: { mergeBase, files: whole, moreFiles: { count: 0, additions: 0, deletions: 0 }, ...totals(whole) },
      },
    };
  };
  /** The runner pushed the branch, and its git proxy said so. */
  const push = async (dir: string, runId: string, branch: string) => {
    const before = git(dir, ['ls-remote', 'origin', `refs/heads/${branch}`]).split('\t')[0] || '0'.repeat(40);
    git(dir, ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`]);
    const after = git(dir, ['rev-parse', 'HEAD']);
    expect((await internal(`/${runId}/github/pushes`, { mountId: app.id, branch, before, after, commits: 1, forced: false })).status).toBe(204);
    return after;
  };

  /** A browser's stream of `github.*` events, collected as they come. */
  const browserEvents = async () => {
    const signIn = await fetch(`${t.url}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:4301' }, body: JSON.stringify({ email: alex.email, password: PASSWORD }) });
    const cookie = (signIn.headers.getSetCookie?.() ?? [])
      .map((value) => value.split(';')[0])
      .join('; ');
    const controller = new AbortController();
    const res = await fetch(`${t.url}/v1/me/events?only=github`, { headers: { cookie }, signal: controller.signal });
    const frames: Array<{ event: string | null; data: Json | null }> = [];
    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      void (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buffer += decoder.decode(value, { stream: true });
            for (let at = buffer.indexOf('\n\n'); at >= 0; at = buffer.indexOf('\n\n')) {
              const lines = buffer.slice(0, at).split('\n').filter((line) => line && !line.startsWith(':'));
              buffer = buffer.slice(at + 2);
              const field = (name: string) => lines.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? null;
              const data = field('data');
              if (field('event')) frames.push({ event: field('event'), data: data ? JSON.parse(data) : null });
            }
          }
        } catch {
          // closed
        }
      })();
    }
    return { res, frames, cookie, close: () => controller.abort() };
  };

  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'otterflo-git-changes-'));
    origin = join(scratch, 'origin.git');
    git(scratch, ['init', '-q', '--bare', origin]);
    const seed = checkout('seed');
    writeFileSync(join(seed, 'README.md'), '# Acme API\n');
    writeFileSync(join(seed, 'app.ts'), Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
    git(seed, ['add', '-A']);
    git(seed, ['commit', '-q', '-m', 'Start']);
    git(seed, ['push', '-q', 'origin', 'HEAD:refs/heads/main']);

    t = await startTestApp({ env: { GITHUB_PROVIDER: 'fake' } });
    alex = await t.signUp('Alex Morgan');
    sam = await t.signUp('Sam Taylor');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
    // Engineering isn't Sam's team: Sam can't read the repo's folder.
    await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Engineering', color: 'violet' }).expect(201);
    const { FakeGithubProvider } = await import('../src/github/services/fake-github.provider.js');
    const fake = t.app.get(FakeGithubProvider);
    fake.addInstallation(INSTALLATION, 'acme');
    fake.addRepo(INSTALLATION, 'acme/api', { defaultBranch: 'main', gitUrl: `file://${origin}` });
    const { url } = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/github/install`).expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await alex.agent.get(`/v1/github/setup?installation_id=${INSTALLATION}&setup_action=install&state=${encodeURIComponent(state)}`).expect(302);
    app = (await alex.agent.post(`/v1/workspaces/${ws}/plugins/repos`).send({ repo: 'acme/api', path: '/Engineering/api' }).expect(201)).body;
    for (const field of ['sandbox:docker|runner-1', 'opencode|runner-1']) await t.redis.hset('otterflo:agents:available', field, String(Date.now() + 600_000));
    const { GitUndosService } = await import('../src/git-changes/services/git-undos.service.js');
    undos = t.app.get(GitUndosService);
    const { GitChangesSweepService } = await import('../src/git-changes/services/git-changes-sweep.service.js');
    sweep = t.app.get(GitChangesSweepService);
    double = new RunnerDouble(origin, scratch);
  });

  afterAll(async () => {
    await double?.stop();
    await t?.redis.hdel('otterflo:agents:available', 'sandbox:docker|runner-1', 'opencode|runner-1');
    await t?.close();
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  let chatId: string;
  let runId: string;
  let branch: string;
  let work: string;
  let first: ReturnType<typeof turn>;

  it("asks the runner for each turn's changes, keeps a turn's report and serves it in every scope", async () => {
    const stream = await browserEvents();
    expect(stream.res.status).toBe(200);
    chatId = await chat('Rate limits');
    runId = await send(chatId, 'Add a Retry-After header to 429 answers');
    const ctx = await contextOf(runId);
    expect(ctx.repos).toHaveLength(1);
    expect(ctx.repos[0]).toMatchObject({ mountId: app.id, changes: true, branchMade: false });
    expect(ctx.repos[0].drops).toBeUndefined();
    branch = ctx.repos[0].branch;

    work = checkout('work');
    git(work, ['switch', '-q', '-c', branch]);
    first = turn(work, branch, { 'app.ts': readFileSync(join(work, 'app.ts'), 'utf8').replace('line 3\n', 'line 3 with a Retry-After header\n'), 'limits.ts': 'export const wait = 30;\n' }, 'Add Retry-After');
    // The report comes before the runner said it made the branch: it makes it.
    expect((await internal(`/${runId}/turns/1/changes`, first.report)).status).toBe(204);
    // A retry replaces it.
    expect((await internal(`/${runId}/turns/1/changes`, first.report)).status).toBe(204);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM git_turn_changes WHERE run_id = $1`, [runId])).rows[0].n).toBe(1);
    expect(await branchRow(chatId)).toMatchObject({ branch, pushed_sha: null });

    const run = (await alex.agent.get(`/v1/runs/${runId}/changes`).expect(200)).body;
    expect(run).toMatchObject({ runId, workspaceId: ws, chatId, taskId: null });
    expect(run.turns).toHaveLength(1);
    expect(run.turns[0].repos[0]).toMatchObject({
      mountId: app.id,
      repo: 'acme/api',
      path: '/Engineering/api',
      branch,
      baseBranch: 'main',
      stats: { files: 2, additions: 2, deletions: 1 },
      moreFiles: { count: 0, additions: 0, deletions: 0 },
      commitCount: 1,
      pushed: false,
      undo: null,
      // Not while the conversation works.
      canUndo: { allowed: false, mode: 'drop', reason: 'Wait for the run to finish, or stop it, then undo.' },
    });
    expect(run.turns[0].repos[0].files.map((file: Json) => [file.path, file.status, file.additions, file.deletions])).toEqual([
      ['app.ts', 'modified', 1, 1],
      ['limits.ts', 'added', 1, 0],
    ]);

    const one = (await changes(chatId, `scope=turn&runId=${runId}&turn=1`).expect(200)).body;
    expect(one).toMatchObject({ scope: 'turn', source: 'turn', pushed: false, base: { sha: first.start }, head: { sha: first.end }, stats: { files: 2, additions: 2, deletions: 1 } });
    expect(one.turn).toMatchObject({ runId, turn: 1, title: 'Add a Retry-After header to 429 answers', agent: { id: 'opencode' }, person: { userId: alex.userId, name: 'Alex Morgan' }, commitCount: 1 });
    const appTs = one.files.find((file: Json) => file.path === 'app.ts');
    expect(appTs.hunks[0].lines.filter((line: Json) => line.kind !== 'context').map((line: Json) => [line.kind, line.text])).toEqual([
      ['del', 'line 3'],
      ['add', 'line 3 with a Retry-After header'],
    ]);
    expect((await changes(chatId, `scope=turn&runId=${runId}&turn=1&path=limits.ts`).expect(200)).body.files.map((file: Json) => file.path)).toEqual(['limits.ts']);

    // Not pushed: Whole branch is the turn's snapshot, the commits are the turn's.
    const whole = (await changes(chatId, 'scope=branch').expect(200)).body;
    expect(whole).toMatchObject({ scope: 'branch', source: 'snapshot', pushed: false, head: { sha: first.end }, stats: { files: 2 } });
    const commits = (await changes(chatId, 'scope=commits').expect(200)).body;
    expect(commits).toMatchObject({ pushed: false, total: 1 });
    expect(commits.commits[0]).toMatchObject({ sha: first.end, subject: 'Add Retry-After', pushed: false, turn: { runId, turn: 1 }, author: { name: 'Alex Morgan', agent: { id: 'opencode' } } });
    await changes(chatId, `scope=commits&sha=${first.end}`).expect(409);
    expect((await changes(chatId, 'scope=turns').expect(200)).body.turns.map((info: Json) => info.turn)).toEqual([1]);

    // The browser's stream heard of it.
    await eventually(async () => (stream.frames.some((frame) => frame.event === 'github.changes.updated' && frame.data?.what === 'turn' && frame.data?.runId === runId) ? true : undefined));
    expect(stream.frames.find((frame) => frame.event === 'github.changes.updated')!.data).toMatchObject({ workspaceId: ws, mountId: app.id, chatId, branch, turn: 1, what: 'turn' });
    expect(stream.frames.every((frame) => frame.event?.startsWith('github.'))).toBe(true);
    stream.close();
    // A browser without ?only=github is still refused.
    expect((await fetch(`${t.url}/v1/me/events`, { headers: { cookie: stream.cookie } })).status).toBe(403);
  });

  it('refuses reports over the caps, for repos the run lacks, without the token, and after the run ended', async () => {
    const tooMany = { ...first.report, files: Array.from({ length: 1001 }, (_, i) => ({ ...first.report.files[0], path: `f${String(i).padStart(4, '0')}.ts`, patch: null, omitted: 'too_large' })) };
    const many = await internal(`/${runId}/turns/2/changes`, tooMany);
    expect(many.status).toBe(400);
    expect(((await many.json()) as Json).error.message).toContain('over 1000 files');
    const big = { ...first.report, files: [{ ...first.report.files[0], patch: `diff --git a/app.ts b/app.ts\n${'+x\n'.repeat(140_000)}` }] };
    expect((await internal(`/${runId}/turns/2/changes`, big)).status).toBe(400);
    const huge = JSON.stringify({ ...first.report, padding: 'x'.repeat(4 * 1024 * 1024 + 10) });
    expect((await internal(`/${runId}/turns/2/changes`, huge)).status).toBe(413);
    expect((await internal(`/${runId}/turns/2/changes`, { ...first.report, mountId: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);
    expect((await internal(`/${runId}/turns/0/changes`, first.report)).status).toBe(400);
    expect((await internal(`/00000000-0000-4000-8000-000000000000/turns/1/changes`, first.report)).status).toBe(404);
    expect((await fetch(`${t.url}/internal/runs/${runId}/turns/1/changes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(first.report) })).status).toBe(401);
  });

  it('keeps the changes from readers who can’t open the repo’s folder', async () => {
    await alex.agent.put(`/v1/chats/${chatId}/members`).send({ people: [{ userId: sam.userId, access: 'view' }] }).expect(200);
    expect((await sam.agent.get(`/v1/runs/${runId}/changes`).expect(200)).body.turns).toEqual([]);
    expect((await changes(chatId, 'scope=branch', sam)).status).toBe(404);
    expect((await changes(chatId, `scope=turn&runId=${runId}&turn=1`, sam)).status).toBe(404);
    expect([403, 404]).toContain((await sam.agent.post(`/v1/runs/${runId}/turns/1/undo`).send({ mountId: app.id })).status);
  });

  it('marks a turn pushed when its push is reported, and reads Whole branch and commits from a mirror', async () => {
    await double.start();
    const pushed = await push(work, runId, branch);
    expect(pushed).toBe(first.end);
    await eventually(async () => ((await t.db.query(`SELECT pushed_at FROM git_turn_changes WHERE run_id = $1`, [runId])).rows[0].pushed_at ? true : undefined));
    const whole = (await changes(chatId, 'scope=branch').expect(200)).body;
    expect(whole).toMatchObject({ source: 'mirror', pushed: true, head: { sha: first.end }, stats: { files: 2, additions: 2, deletions: 1 } });
    expect(whole.files.find((file: Json) => file.path === 'limits.ts').hunks).toHaveLength(1);
    const commits = (await changes(chatId, 'scope=commits').expect(200)).body;
    expect(commits).toMatchObject({ source: 'mirror', pushed: true, total: 1 });
    expect(commits.commits[0]).toMatchObject({ sha: first.end, pushed: true, turn: { runId, turn: 1 }, author: { name: 'Alex Morgan', agent: { id: 'opencode' } } });
    const commit = (await changes(chatId, `scope=commits&sha=${first.end}`).expect(200)).body;
    expect(commit).toMatchObject({ scope: 'commit', source: 'mirror', commit: { sha: first.end, subject: 'Add Retry-After' } });
    expect(commit.files.map((file: Json) => file.path)).toEqual(['app.ts', 'limits.ts']);

    // The branch strip: no pull request, no checks on the head yet, no push waiting.
    expect((await alex.agent.get(`/v1/chats/${chatId}/branches`).expect(200)).body[0]).toMatchObject({ branch, pushedSha: first.end, headChecks: null, waitingPush: false, pullRequest: null });

    // Viewed, then new to you.
    const limits = whole.files.find((file: Json) => file.path === 'limits.ts');
    expect((await alex.agent.put(`/v1/plugins/repos/${app.id}/views`).send({ branch, path: 'limits.ts', viewed: true, blobSha: limits.newSha }).expect(200)).body).toEqual({ path: 'limits.ts', viewed: { viewed: true, stale: false } });
    await alex.agent.put(`/v1/plugins/repos/${app.id}/seen`).send({ branch, sha: first.end }).expect(204);
    expect((await changes(chatId, 'scope=branch').expect(200)).body.viewer).toEqual({ viewed: { 'limits.ts': { viewed: true, stale: false } }, newToYou: [], seenSha: first.end });
  });

  it('refuses Undo this turn while the conversation works, then reverts a pushed turn with a new commit', async () => {
    const refused = await alex.agent.post(`/v1/runs/${runId}/turns/1/undo`).send({ mountId: app.id }).expect(409);
    expect(refused.body.error).toMatchObject({ code: 'run_active', message: 'Wait for the run to finish, or stop it, then undo.' });
    await finish(runId);
    // The run view's summary: the run's `git.changes`, whole for Alex, hidden from Sam, who can't open the repo's folder.
    const gitEvents = async (who: typeof alex) => {
      const key = (await who.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Events' }).expect(201)).body.key as string;
      const text = await (await fetch(`${t.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${key}` } })).text();
      return text
        .split('\n\n')
        .filter((frame) => frame.includes('event: git.changes'))
        .map((frame) => JSON.parse(frame.split('\n').find((line) => line.startsWith('data: '))!.slice(6)) as Json);
    };
    const seen = await gitEvents(alex);
    expect(seen).toHaveLength(2);
    expect(seen.at(-1)).toMatchObject({ turn: 1, mountId: app.id, repo: 'acme/api', path: '/Engineering/api', branch, stats: { files: 2, additions: 2, deletions: 1 }, moreFiles: { count: 0 } });
    expect(seen.at(-1)!.files.map((file: Json) => file.path)).toEqual(['app.ts', 'limits.ts']);
    expect((await gitEvents(sam)).map(({ seq: _seq, ...rest }) => rest)).toEqual([
      { turn: 1, hidden: true },
      { turn: 1, hidden: true },
    ]);
    // A report after the run's last event: refused.
    expect((await internal(`/${runId}/turns/2/changes`, first.report)).status).toBe(409);
    // Only the run's person undoes.
    expect([403, 404]).toContain((await sam.agent.post(`/v1/runs/${runId}/turns/1/undo`).send({ mountId: app.id })).status);

    const started = (await alex.agent.post(`/v1/runs/${runId}/turns/1/undo`).send({ mountId: app.id }).expect(202)).body.undo;
    expect(started).toMatchObject({ mode: 'revert', state: 'pending', by: { userId: alex.userId, name: 'Alex Morgan' } });
    await undos.idle();
    const done = (await alex.agent.get(`/v1/runs/${runId}/turns/1/undo?mountId=${app.id}`).expect(200)).body.undo;
    expect(done).toMatchObject({ id: started.id, mode: 'revert', state: 'done', sha: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(double.jobs.at(-1)).toMatchObject({ op: 'revert_turn', repo: 'acme/api', branch, startSha: first.start, endSha: first.end, author: { name: 'Otterflo for Alex Morgan' } });
    // GitHub hears the commit it takes back, not what Alex asked in the chat, nor what the chat is called.
    expect(double.jobs.at(-1)!.message).toMatch(new RegExp(`^Undo "Add Retry-After"\\n\\nReverts the changes OpenCode made for Alex Morgan in http\\S+/chats/${chatId.replaceAll('-', '')}\\.$`));
    // GitHub has the reverting commit on top: the branch is back where it started, history kept.
    const tip = git(work, ['ls-remote', 'origin', `refs/heads/${branch}`]).split('\t')[0];
    expect(tip).toBe(done.sha);
    git(work, ['fetch', '-q', 'origin']);
    expect(git(work, ['rev-parse', `${done.sha}^`])).toBe(first.end);
    expect(git(work, ['diff', '--stat', first.start, done.sha])).toBe('');
    expect((await branchRow(chatId)).pushed_sha).toBe(done.sha);
    // Once per turn and repo.
    expect((await alex.agent.post(`/v1/runs/${runId}/turns/1/undo`).send({ mountId: app.id }).expect(409)).body.error.code).toBe('already_undone');
    const listed = (await alex.agent.get(`/v1/runs/${runId}/changes`).expect(200)).body.turns[0].repos[0];
    expect(listed).toMatchObject({ pushed: true, undo: { state: 'done' }, canUndo: { allowed: false } });
  });

  it('says a later change to the same lines makes the undo a conflict, and asks the conversation to fix it', async () => {
    const second = await send(chatId, 'Make the wait 60 seconds');
    git(work, ['pull', '-q', 'origin', branch]);
    const two = turn(work, branch, { 'limits.ts': 'export const wait = 60;\n' }, 'Wait 60 seconds');
    expect((await internal(`/${second}/turns/1/changes`, two.report)).status).toBe(204);
    await push(work, second, branch);
    await finish(second);
    const third = await send(chatId, 'Make the wait 90 seconds');
    const three = turn(work, branch, { 'limits.ts': 'export const wait = 90;\n' }, 'Wait 90 seconds');
    expect((await internal(`/${third}/turns/1/changes`, three.report)).status).toBe(204);
    await push(work, third, branch);
    await finish(third);

    await alex.agent.post(`/v1/runs/${second}/turns/1/undo`).send({ mountId: app.id }).expect(202);
    await undos.idle();
    const undo = (await alex.agent.get(`/v1/runs/${second}/turns/1/undo?mountId=${app.id}`).expect(200)).body.undo;
    expect(undo).toMatchObject({ mode: 'revert', state: 'conflict', conflictFiles: ['limits.ts'] });
    // Nothing was pushed.
    expect(git(work, ['ls-remote', 'origin', `refs/heads/${branch}`]).split('\t')[0]).toBe(three.end);
    // "Ask Otterflo to fix" goes to the conversation (the pull request stream answers it).
    const fix = await alex.agent.post(`/v1/runs/${second}/turns/1/undo/fix`).send({ mountId: app.id });
    expect([201, 501]).toContain(fix.status);
    await alex.agent.post(`/v1/runs/${third}/turns/1/undo/fix`).send({ mountId: app.id }).expect(409);
  });

  it("drops an unpushed turn at its session's next run, and makes a pending drop moot when the session goes", async () => {
    const dropChat = await chat('Drop it');
    const firstRun = await send(dropChat, 'Add a health check');
    const dropBranch = (await contextOf(firstRun)).repos[0].branch as string;
    const session = (
      await t.db.query(
        `INSERT INTO agent_sessions (workspace_id, kind, key, chat_id, user_id, agent, state) VALUES ($1, 'chat', $2, $3, $4, $5, 'ready') RETURNING id`,
        [ws, `e2e-${dropChat}`, dropChat, alex.userId, JSON.stringify({ id: 'opencode', name: 'OpenCode' })],
      )
    ).rows[0].id as string;
    await t.db.query(`UPDATE runs SET session_id = $1 WHERE id = $2`, [session, firstRun]);
    const dir = checkout('drop');
    git(dir, ['switch', '-q', '-c', dropBranch]);
    const health = turn(dir, dropBranch, { 'health.ts': 'export const ok = true;\n' }, 'Add a health check');
    expect((await internal(`/${firstRun}/turns/1/changes`, { ...health.report, branch: dropBranch })).status).toBe(204);
    await finish(firstRun);

    const started = (await alex.agent.post(`/v1/runs/${firstRun}/turns/1/undo`).send({ mountId: app.id }).expect(202)).body.undo;
    expect(started).toMatchObject({ mode: 'drop', state: 'pending' });
    // Treated as undone at once: Whole branch leaves it out.
    expect((await alex.agent.get(`/v1/chats/${dropChat}/branches/${app.id}/changes?scope=branch`).expect(200)).body).toMatchObject({ pushed: false, files: [], stats: { files: 0 } });

    // The session's next run gets the drop before its agent starts, and says how it went.
    const nextRun = await send(dropChat, 'Carry on');
    await t.db.query(`UPDATE runs SET session_id = $1 WHERE id = $2`, [session, nextRun]);
    const next = await contextOf(nextRun);
    expect(next.repos[0].drops).toEqual([{ undoId: started.id, runId: firstRun, turn: 1, startSha: health.start, endSha: health.end, title: 'Add a health check' }]);
    expect((await internal(`/${nextRun}/github/undos/${started.id}`, { state: 'done', sha: health.start })).status).toBe(204);
    expect((await alex.agent.get(`/v1/runs/${firstRun}/turns/1/undo?mountId=${app.id}`).expect(200)).body.undo).toMatchObject({ state: 'done', mode: 'drop' });
    // An undo that isn't this run's conversation's: 404.
    expect((await internal(`/${runId}/github/undos/${started.id}`, { state: 'done' })).status).toBe(404);
    await finish(nextRun);

    // Another unpushed turn; its session ends before a run applies the drop: moot.
    const later = await send(dropChat, 'Add a version route');
    await t.db.query(`UPDATE runs SET session_id = $1 WHERE id = $2`, [session, later]);
    git(dir, ['reset', '-q', '--hard', health.start]);
    const version = turn(dir, dropBranch, { 'version.ts': 'export const version = 1;\n' }, 'Add a version route');
    expect((await internal(`/${later}/turns/1/changes`, version.report)).status).toBe(204);
    await finish(later);
    const pending = (await alex.agent.post(`/v1/runs/${later}/turns/1/undo`).send({ mountId: app.id }).expect(202)).body.undo;
    await t.db.query(`UPDATE agent_sessions SET state = 'gone', ended_at = now(), end_reason = 'expired' WHERE id = $1`, [session]);
    await sweep.sweep();
    expect((await alex.agent.get(`/v1/runs/${later}/turns/1/undo?mountId=${app.id}`).expect(200)).body.undo).toMatchObject({
      id: pending.id,
      state: 'moot',
      message: 'These changes were never pushed, and the copy that held them is gone.',
    });
  });
});
