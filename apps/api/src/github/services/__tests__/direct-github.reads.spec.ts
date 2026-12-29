import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { ProviderError } from '../../lib/github-provider.js';
import { fromFork } from '../../lib/merge-cards.js';
import { DirectGithubProvider } from '../direct-github.provider.js';

const SHA = 'c'.repeat(40);

/** A fake GitHub for the reads: ETags, rate-limit headers, and what it was asked. */
describe("the direct provider's reads: REST, kept with ETags, within GitHub's rate limits", () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const seen: Array<{ path: string; ifNoneMatch: string | undefined; accept: string | undefined }> = [];
  let remaining = 4000;
  let refuse = false;
  let server: Server;
  let provider: DirectGithubProvider;
  const link = { installationId: '77', workspaceId: 'w1' };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = req.url ?? '';
      seen.push({ path, ifNoneMatch: req.headers['if-none-match'] as string | undefined, accept: req.headers.accept });
      const limits = { 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) };
      const send = (status: number, value: unknown, extra: Record<string, string> = {}) =>
        res.writeHead(status, { 'content-type': 'application/json', ...limits, ...extra }).end(value === undefined ? undefined : JSON.stringify(value));
      if (path.startsWith('/app/installations/77/access_tokens')) return send(201, { token: `ghs_${seen.length}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() });
      if (refuse) return send(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
      if (path === '/repos/acme/app/branches?per_page=100&page=1') {
        if (req.headers['if-none-match'] === '"b1"') return send(304, undefined, { etag: '"b1"' });
        return send(200, [{ name: 'main', commit: { sha: SHA } }, { name: 'otterflo/DEV-1-x', commit: { sha: 'd'.repeat(40) } }], { etag: '"b1"' });
      }
      if (path.startsWith('/repos/acme/orders/pulls?state=open')) {
        // Of the repo itself, of a fork, and of a fork that is gone.
        const repos = [{ full_name: 'acme/orders' }, { full_name: 'drew-ellis/orders' }, null];
        return send(200, repos.map((repo, index) => ({
          ...{ number: 9 - index, html_url: `https://github.example/acme/orders/pull/${9 - index}`, title: 'Fix', state: 'open', draft: false, merged_at: null },
          ...{ head: { ref: 'main', sha: 'e'.repeat(40), repo }, base: { ref: 'main', repo: { full_name: 'acme/orders' } }, user: { login: 'drew-ellis' } },
        })));
      }
      if (path.startsWith('/repos/acme/app/pulls?state=open')) {
        return send(200, [
          { number: 7, html_url: 'https://github.example/acme/app/pull/7', title: 'Fix', state: 'open', draft: false, merged_at: null, head: { ref: 'sam/fix', sha: 'e'.repeat(40) }, base: { ref: 'main' }, user: { login: 'sam-taylor' }, created_at: '2026-11-27T10:00:00Z', updated_at: '2026-11-27T11:00:00Z' },
        ]);
      }
      if (path === '/repos/acme/app/pulls/7') {
        return send(200, {
          ...{ number: 7, html_url: 'https://github.example/acme/app/pull/7', title: 'Fix', state: 'open', draft: false, merged_at: null, user: { login: 'sam-taylor' } },
          ...{ head: { ref: 'sam/fix', sha: 'e'.repeat(40), repo: { full_name: 'acme/app' } }, base: { ref: 'main', repo: { full_name: 'acme/app' } } },
          ...{ mergeable_state: 'clean', additions: 40, deletions: 8, changed_files: 2, updated_at: '2026-11-27T11:00:00Z' },
        });
      }
      if (path === `/repos/acme/app/contents/src?ref=${SHA}`) {
        return send(200, [
          { type: 'file', name: 'a.ts', path: 'src/a.ts', size: 12 },
          { type: 'dir', name: 'lib', path: 'src/lib', size: 0 },
          { type: 'submodule', name: 'vendor', path: 'src/vendor', size: 0 },
        ]);
      }
      if (path === `/repos/acme/app/contents/src/a.ts?ref=${SHA}`) return send(200, { type: 'file', name: 'a.ts', path: 'src/a.ts', size: 12, encoding: 'base64', content: Buffer.from('export {};\n\n').toString('base64') });
      if (path === `/repos/acme/app/contents/big.txt?ref=${SHA}` && req.headers.accept === 'application/vnd.github.raw+json') {
        res.writeHead(200, { 'content-type': 'application/octet-stream', ...limits });
        res.end('x'.repeat(5000));
        return;
      }
      if (path === `/repos/acme/app/contents/big.txt?ref=${SHA}`) return send(200, { type: 'file', name: 'big.txt', path: 'big.txt', size: 5000, encoding: 'none', content: '' });
      if (path === '/repos/acme/app/commits/main' && req.headers.accept === 'application/vnd.github.sha') {
        res.writeHead(200, { 'content-type': 'text/plain', ...limits });
        res.end(SHA);
        return;
      }
      if (path.startsWith(`/repos/acme/app/commits?sha=${SHA}`)) return send(200, [{ sha: SHA, commit: { message: 'Fix rounding\n\nLonger text', author: { name: 'Sam Taylor', date: '2026-11-27T09:00:00Z' } } }]);
      if (path === `/repos/acme/app/compare/main...${SHA}`) return send(200, { ahead_by: 3, behind_by: 1, files: [{ filename: 'src/a.ts', status: 'modified', patch: '@@ -1 +1,2 @@\n-x\n+y\n+z' }] });
      if (path.startsWith('/repos/acme/app/commits/') && path.endsWith('/check-runs?per_page=100')) {
        return send(200, { check_runs: [{ name: 'tests', status: 'completed', conclusion: 'failure', html_url: 'https://github.example/r/1', completed_at: '2026-11-27T11:00:00Z', output: { title: '1 failed', summary: 'x'.repeat(600) } }] });
      }
      if (path.startsWith('/installation/repositories')) {
        return send(200, { repositories: [{ id: 9, full_name: 'acme/app', private: true, default_branch: 'main', description: 'The store', language: 'TypeScript', pushed_at: '2026-11-27T08:00:00Z' }] });
      }
      return send(404, { message: 'Not Found' });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const keyPath = join(mkdtempSync(join(tmpdir(), 'otterflo-github-reads-')), 'app.pem');
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
    provider = new DirectGithubProvider({
      GITHUB_PROVIDER: 'direct',
      GITHUB_APP_ID: '123456',
      GITHUB_APP_PRIVATE_KEY_PATH: keyPath,
      GITHUB_WEBHOOK_SECRET: 'a-webhook-secret-for-tests',
      GITHUB_API_URL: base,
      GITHUB_URL: base,
    } as unknown as Env);
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => {
    seen.length = 0;
    remaining = 4000;
    refuse = false;
  });

  const calls = (prefix: string) => seen.filter((call) => call.path.startsWith(prefix));

  it("keeps an answer, asks again with its ETag, and spends one token on many reads", async () => {
    expect(await provider.branches(link, 'acme/app', 100)).toEqual([
      { name: 'main', sha: SHA },
      { name: 'otterflo/DEV-1-x', sha: 'd'.repeat(40) },
    ]);
    await provider.branches(link, 'acme/app', 100);
    // Fresh: GitHub isn't asked again.
    expect(calls('/repos/acme/app/branches')).toHaveLength(1);
    provider.cache.renew('77 application/vnd.github+json /repos/acme/app/branches?per_page=100&page=1', -1);
    await provider.branches(link, 'acme/app', 100);
    const asked = calls('/repos/acme/app/branches');
    expect(asked).toHaveLength(2);
    expect(asked[1]!.ifNoneMatch).toBe('"b1"');
    // The read token was minted once and kept.
    expect(calls('/app/installations/77/access_tokens')).toHaveLength(1);
  });

  it("tells a fork's pull requests in a list from the repo's own", async () => {
    const pulls = await provider.listPulls(link, 'acme/orders', 'open', 50);
    expect(pulls.map((pull) => [pull.number, pull.headRepo, fromFork(pull)])).toEqual([
      [9, 'acme/orders', false],
      [8, 'drew-ellis/orders', true],
      [7, null, true],
    ]);
  });

  it('reads pull requests, a folder, a file, a commit and a compare', async () => {
    const [pull] = await provider.listPulls(link, 'acme/app', 'open', 50);
    expect(pull).toMatchObject({ number: 7, author: 'sam-taylor', headRef: 'sam/fix', createdAt: '2026-11-27T10:00:00Z' });
    expect(await provider.commitOf(link, 'acme/app', 'main')).toBe(SHA);
    expect(await provider.commitOf(link, 'acme/app', SHA)).toBe(SHA);
    expect(await provider.folder(link, 'acme/app', SHA, 'src')).toEqual([
      { name: 'a.ts', path: 'src/a.ts', kind: 'file', size: 12 },
      { name: 'lib', path: 'src/lib', kind: 'folder', size: null },
      { name: 'vendor', path: 'src/vendor', kind: 'file', size: null },
    ]);
    await expect(provider.folder(link, 'acme/app', SHA, 'src/a.ts')).rejects.toThrow(/is a file/);
    const file = await provider.file(link, 'acme/app', SHA, 'src/a.ts', 1024);
    expect(file.bytes.toString()).toBe('export {};\n\n');
    expect(file.truncated).toBe(false);
    // Over GitHub's 1 MB the content is read raw, its first bytes only.
    const big = await provider.file(link, 'acme/app', SHA, 'big.txt', 1000);
    expect(big).toMatchObject({ size: 5000, truncated: true });
    expect(big.bytes.length).toBe(1000);
    expect(await provider.lastCommit(link, 'acme/app', SHA, 'src')).toEqual({ sha: SHA, message: 'Fix rounding', author: 'Sam Taylor', date: '2026-11-27T09:00:00Z' });
    expect(await provider.compare(link, 'acme/app', 'main', SHA)).toEqual({ aheadBy: 3, behindBy: 1, files: [{ path: 'src/a.ts', status: 'modified', patch: '@@ -1 +1,2 @@\n-x\n+y\n+z' }] });
    const [check] = await provider.checks(link, 'acme/app', 'e'.repeat(40));
    expect(check).toMatchObject({ name: 'tests', conclusion: 'failure', completedAt: '2026-11-27T11:00:00Z' });
    expect(check!.summary!.startsWith('1 failed\nxxx')).toBe(true);
    expect(check!.summary!.length).toBe(400);
    expect(await provider.repositories(link, 10)).toEqual([
      { id: '9', repo: 'acme/app', private: true, defaultBranch: 'main', description: 'The store', language: 'TypeScript', pushedAt: '2026-11-27T08:00:00Z' },
    ]);
  });

  it('reads one pull request with whether it merges and its size, for nobody in particular only while there are calls to spare', async () => {
    const read = { number: 7, state: 'open', headSha: 'e'.repeat(40), baseRef: 'main', mergeableState: 'clean', additions: 40, deletions: 8, changedFiles: 2, updatedAt: '2026-11-27T11:00:00Z' };
    expect(await provider.pull(link, 'acme/app', 7, { spare: true })).toMatchObject(read);
    // This answer says so: many calls are used up, though not all.
    remaining = 900;
    expect(await provider.pull(link, 'acme/app', 7, { spare: true })).toMatchObject(read);
    await expect(provider.pull(link, 'acme/app', 7, { spare: true })).rejects.toMatchObject({ status: 429, transient: true });
    expect(calls('/repos/acme/app/pulls/7')).toHaveLength(2);
    // Someone waits for this one.
    expect(await provider.pull(link, 'acme/app', 7)).toMatchObject(read);
    remaining = 4000;
    await provider.pull(link, 'acme/app', 7);
    expect(await provider.pull(link, 'acme/app', 7, { spare: true })).toMatchObject(read);
  });

  it("uses what it kept while the rate limit is used up, and says when it resets otherwise", async () => {
    await provider.listPulls(link, 'acme/app', 'open', 50);
    provider.cache.renew('77 application/vnd.github+json /repos/acme/app/pulls?state=open&sort=created&direction=desc&per_page=50', -1);
    refuse = true;
    // Refused for the rate limit: the kept answer, however old.
    expect((await provider.listPulls(link, 'acme/app', 'open', 50))[0]!.number).toBe(7);
    // Held now: nothing new is asked, and a read with nothing kept says when to try again.
    const before = seen.length;
    const error = await provider.compare(link, 'acme/app', 'main', 'b'.repeat(40)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).status).toBe(429);
    expect((error as ProviderError).message).toMatch(/rate limit for acme\/app is used up until \d\d:\d\d UTC/);
    expect(seen.length).toBe(before);
  });
});
