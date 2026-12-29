import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import type { MountEntry } from '../../../github/lib/mount-entries.js';
import { DirectGithubProvider } from '../../../github/services/direct-github.provider.js';
import type { GithubInstallationsService } from '../../../github/services/github-installations.service.js';
import { OpenPullsService } from '../open-pulls.service.js';

/** GitHub itself, over HTTP, so what is counted here is what GitHub is asked. */
describe("each repo's open pull requests, kept (contracts/github.md, \"Changes across repos\")", () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  /** The lists asked for: the repo, and the ETag it came with. */
  let asked: Array<{ repo: string; ifNoneMatch: string | undefined }> = [];
  /** The open pull requests of a repo, by title. One of its own unless said. */
  let titles = new Map<string, string[]>();
  /** Repos GitHub never answers for. */
  let silent = new Set<string>();
  let status = new Map<string, number>();
  let limited = false;
  let server: Server;
  /** The test GitHub is asked in: what one before it asked may still arrive. */
  let round = 0;
  let provider: DirectGithubProvider;
  let service: OpenPullsService;
  let suspended: boolean;

  const mount = (name: string, patch: Partial<MountEntry> = {}): MountEntry => ({ id: `mount-${name}`, workspaceId: 'w1', teamId: 't1', rootId: 'r1', path: `/General/${name}`, repo: `acme/${name}`, defaultBranch: 'main', installationId: '77', ...patch });
  const mounts = (count: number) => Array.from({ length: count }, (_, n) => mount(`repo-${n}`));
  const look = async (of: MountEntry[] = [mount('api')], from = service) => {
    const lists = await from.of('w1', of);
    return of.map((each) => {
      const { pulls, unread } = lists.get(each.id)!;
      return { titles: pulls?.map((pull) => pull.title) ?? null, unread };
    });
  };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const [, of, path = ''] = /^\/(\d+)(\/.*)$/.exec(req.url ?? '') ?? [];
      if (path.startsWith('/app/installations/77/access_tokens')) {
        res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ token: 'ghs_1', expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
        return;
      }
      const repo = /^\/repos\/acme\/([^/]+)\/pulls\?state=open&sort=created&direction=desc&per_page=100$/.exec(path)?.[1];
      if (!repo || Number(of) !== round) return void res.writeHead(404).end('{}');
      const ifNoneMatch = req.headers['if-none-match'] as string | undefined;
      asked.push({ repo, ifNoneMatch });
      if (silent.has(repo)) return;
      const left = { 'content-type': 'application/json', 'x-ratelimit-remaining': limited ? '0' : '4000', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) };
      if (limited) return void res.writeHead(403, left).end(JSON.stringify({ message: 'API rate limit exceeded' }));
      if (status.has(repo)) return void res.writeHead(status.get(repo)!, left).end(JSON.stringify({ message: 'No' }));
      const open = titles.get(repo) ?? [`Of ${repo}`];
      const etag = `"${open.join()}"`;
      if (ifNoneMatch === etag) return void res.writeHead(304, { ...left, etag }).end();
      const pulls = open.map((title, n) => ({ number: n + 1, html_url: `https://github.example/acme/${repo}/pull/${n + 1}`, title, state: 'open', merged_at: null, head: { ref: `b${n}`, sha: 'a'.repeat(40), repo: { full_name: `acme/${repo}` } }, base: { ref: 'main' }, user: { login: 'sam-taylor' } }));
      res.writeHead(200, { ...left, etag }).end(JSON.stringify(pulls));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterAll(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    // Only the clock is held: the waits and the network are real.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
    round += 1;
    asked = [];
    titles = new Map();
    silent = new Set();
    status = new Map();
    limited = false;
    suspended = false;
    const keyPath = join(mkdtempSync(join(tmpdir(), 'otterflo-open-pulls-')), 'app.pem');
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${round}`;
    provider = new DirectGithubProvider({ GITHUB_PROVIDER: 'direct', GITHUB_APP_ID: '123456', GITHUB_APP_PRIVATE_KEY_PATH: keyPath, GITHUB_WEBHOOK_SECRET: 'a-webhook-secret-for-tests', GITHUB_API_URL: base, GITHUB_URL: base } as unknown as Env);
    const installations = { forWorkspace: async () => ({ installationId: '77', workspaceId: 'w1' }), connected: (_found: unknown, id: string) => id === '77' && !suspended } as unknown as GithubInstallationsService;
    service = new OpenPullsService(provider, installations);
  });
  afterEach(() => vi.useRealTimers());
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  it('asks GitHub once a repo, however many people look at once', async () => {
    const all = mounts(30);
    const looks = await Promise.all(Array.from({ length: 10 }, () => look(all)));
    expect(asked).toHaveLength(30);
    for (const seen of looks) expect(seen).toEqual(all.map((each) => ({ titles: [`Of ${each.repo.slice(5)}`], unread: null })));
  });

  it('uses a list for 15 seconds, then asks again with its ETag', async () => {
    await look();
    later(14_000);
    await look();
    expect(asked).toEqual([{ repo: 'api', ifNoneMatch: undefined }]);
    later(1_000);
    expect(await look()).toEqual([{ titles: ['Of api'], unread: null }]);
    expect(asked).toEqual([{ repo: 'api', ifNoneMatch: undefined }, { repo: 'api', ifNoneMatch: '"Of api"' }]);
    // GitHub's 304 counts as a new answer.
    later(14_000);
    await look();
    expect(asked).toHaveLength(2);
  });

  it('asks again once a pull request of the repo changed, and forgets a read that was going on', async () => {
    await look([mount('api'), mount('web')]);
    titles.set('api', ['Of api', 'New']);
    service.changed('Acme/API');
    expect(await look([mount('api'), mount('web')])).toEqual([
      { titles: ['Of api', 'New'], unread: null },
      { titles: ['Of web'], unread: null },
    ]);
    expect(asked.map((each) => each.repo)).toEqual(['api', 'web', 'api']);
    service.changed('acme/api');
    const before = look();
    service.changed('acme/api');
    titles.set('api', ['Newest']);
    await before;
    expect(await look()).toEqual([{ titles: ['Newest'], unread: null }]);
  });

  it('answers without the repos that say nothing, and has them once they do', async () => {
    const all = mounts(30);
    silent = new Set(['repo-3', 'repo-11', 'repo-29']);
    service.waits = { one: 700, all: 6_000 };
    const began = performance.now();
    const seen = await look(all);
    // They hold up their own places only, not one after another.
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(seen.flatMap((each, n) => (each.unread ? [[n, each]] : []))).toEqual([3, 11, 29].map((n) => [n, { titles: null, unread: 'unreachable' }]));
    expect(seen.filter((each) => each.titles)).toHaveLength(27);
    // The next one who looks doesn't wait for them again, and doesn't ask again while they are being asked.
    later(700);
    const again = performance.now();
    await look(all);
    expect(performance.now() - again).toBeLessThan(700);
    expect(asked).toHaveLength(30);
  });

  it('answers soon when GitHub says nothing at all', async () => {
    const all = mounts(200);
    silent = new Set(all.map((each) => each.repo.slice(5)));
    service.waits = { one: 100, all: 250 };
    vi.useRealTimers();
    const began = performance.now();
    const seen = await look(all);
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(seen.every((each) => each.unread === 'unreachable' && each.titles === null)).toBe(true);
    // Eight at a time, and none once the time for all of them is up.
    expect(asked.length).toBeLessThanOrEqual(24);
  });

  it("keeps showing what it had when a repo can't be read, says so, and leaves it alone for a while", async () => {
    await look();
    later(60_000);
    status.set('api', 502);
    expect(await look()).toEqual([{ titles: ['Of api'], unread: 'unreachable' }]);
    await look();
    expect(asked).toHaveLength(2);
    later(5_000);
    status.clear();
    expect(await look()).toEqual([{ titles: ['Of api'], unread: null }]);
    // Not for ever: what was open an hour ago says little.
    status.set('api', 502);
    later(3_600_000);
    expect(await look()).toEqual([{ titles: null, unread: 'unreachable' }]);
  });

  it("asks nothing while GitHub's limit is used up", async () => {
    await look();
    later(60_000);
    limited = true;
    expect(await look()).toEqual([{ titles: ['Of api'], unread: 'rate_limited' }]);
    const before = asked.length;
    later(10_000);
    expect(await look([mount('api'), mount('web')])).toEqual([
      { titles: ['Of api'], unread: 'rate_limited' },
      { titles: null, unread: 'rate_limited' },
    ]);
    expect(asked).toHaveLength(before);
  });

  it("has nothing of a repo Otterflo can't get to", async () => {
    await look();
    expect(await look([mount('api', { removedFromApp: true }), mount('web', { installationId: '78' })])).toEqual([
      { titles: null, unread: 'disconnected' },
      { titles: null, unread: 'disconnected' },
    ]);
    // GitHub says so first: not even what was read before.
    later(60_000);
    status.set('api', 404);
    expect(await look()).toEqual([{ titles: null, unread: 'disconnected' }]);
    suspended = true;
    expect(await look()).toEqual([{ titles: null, unread: 'disconnected' }]);
    expect(asked).toHaveLength(2);
  });
});
