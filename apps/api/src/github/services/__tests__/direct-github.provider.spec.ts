import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { ProviderError } from '../../lib/github-provider.js';
import { githubSignature } from '../../lib/webhook-signature.js';
import { DirectGithubProvider } from '../direct-github.provider.js';

/** A fake GitHub: the few REST calls the direct provider makes, and what it was sent. */
interface Seen {
  method: string;
  path: string;
  authorization: string | undefined;
  body: any;
}

describe('the direct provider (our GitHub App)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const seen: Seen[] = [];
  let server: Server;
  let base: string;
  let provider: DirectGithubProvider;
  const link = { installationId: '77', workspaceId: 'w1' };

  const read = (req: IncomingMessage) =>
    new Promise<any>((resolve) => {
      let text = '';
      req.on('data', (chunk) => (text += chunk));
      req.on('end', () => resolve(text ? JSON.parse(text) : null));
    });

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = await read(req);
      const path = req.url ?? '';
      seen.push({ method: req.method ?? '', path, authorization: req.headers.authorization, body });
      const send = (status: number, value: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      if (path === '/app/installations/77/access_tokens') return send(201, { token: `ghs_${seen.length}`, expires_at: '2026-11-27T11:00:00Z' });
      if (path === '/app/installations/77') return send(200, { id: 77, account: { login: 'acme', type: 'Organization' }, repository_selection: 'selected', suspended_at: null });
      if (path === '/app/installations/404') return send(404, { message: 'Not Found' });
      if (path === '/login/oauth/access_token') return send(200, body.code === 'good' ? { access_token: 'ghu_person' } : { error: 'bad_verification_code' });
      if (path.startsWith('/user/installations')) return send(200, { installations: [{ id: 77 }] });
      if (path === '/repos/acme/app') return send(200, { id: 9, full_name: 'acme/app', private: true, default_branch: 'main' });
      if (path === '/repos/acme/app/branches/otterflo/DEV-1-x') return send(200, { name: 'otterflo/DEV-1-x' });
      if (path.startsWith('/repos/acme/app/branches/')) return send(404, { message: 'Branch not found' });
      if (path === '/repos/acme/app/pulls' && req.method === 'POST') {
        return send(201, { number: 14, html_url: 'https://github.example/acme/app/pull/14', title: body.title, state: 'open', draft: body.draft, merged_at: null, head: { ref: body.head, sha: 'b'.repeat(40) }, base: { ref: body.base } });
      }
      if (path === '/repos/acme/app/pulls/broken') return send(500, { message: 'oops' });
      // Merges, as GitHub answers them: acme/app takes squash merges only; #9 is blocked.
      const merge = /^\/repos\/acme\/(app|lib)\/pulls\/(\d+)\/merge$/.exec(path);
      if (req.method === 'PUT' && merge) {
        if (merge[1] === 'app' && body.merge_method !== 'squash') {
          return send(405, { message: `${body.merge_method === 'rebase' ? 'Rebase merges' : 'Merge commits'} are not allowed on this repository.`, documentation_url: 'https://docs.github.com/rest/pulls/pulls#merge-a-pull-request' });
        }
        if (merge[2] === '9') return send(405, { message: 'Pull Request is not mergeable', documentation_url: 'https://docs.github.com/rest/pulls/pulls#merge-a-pull-request' });
        if (merge[2] === '404') return send(404, { message: 'Not Found' });
        if (body.sha !== 'c'.repeat(40)) return send(409, { message: 'Head branch was modified. Review and try the merge again.' });
        return send(200, { sha: 'd'.repeat(40), merged: true, message: 'Pull Request successfully merged' });
      }
      return send(404, { message: 'Not Found' });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const keyPath = join(mkdtempSync(join(tmpdir(), 'otterflo-github-')), 'app.pem');
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }));
    provider = new DirectGithubProvider({
      GITHUB_PROVIDER: 'direct',
      GITHUB_APP_ID: '123456',
      GITHUB_APP_PRIVATE_KEY_PATH: keyPath,
      GITHUB_WEBHOOK_SECRET: 'a-webhook-secret-for-tests',
      GITHUB_APP_SLUG: 'otterflo-acme',
      GITHUB_CLIENT_ID: 'Iv1.client',
      GITHUB_CLIENT_SECRET: 'client-secret',
      GITHUB_API_URL: base,
      GITHUB_URL: base,
    } as unknown as Env);
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('is on, and acts as the App', async () => {
    expect(provider.configured).toBe(true);
    expect(await provider.isConfigured()).toBe(true);
    expect(provider.actsAs).toBe('app');
    expect(await provider.installUrl({ state: 's.t' })).toBe(`${base}/apps/otterflo-acme/installations/new?state=s.t`);
  });

  it('gives the git proxy GitHub with a token for that one repo, contents only, signed by the App', async () => {
    seen.length = 0;
    const upstream = await provider.gitUpstream(link, 'acme/app', 'write');
    expect(upstream.url).toBe(`${base}/acme/app.git`);
    expect(Buffer.from(upstream.authorization.replace('Basic ', ''), 'base64').toString()).toBe('x-access-token:ghs_1');
    expect(upstream.expiresAt).toBe('2026-11-27T11:00:00Z');
    const minted = seen[0]!;
    expect(minted.body).toEqual({ permissions: { contents: 'write' }, repositories: ['app'] });
    const [header, payload, signature] = minted.authorization!.replace('Bearer ', '').split('.');
    expect(verify('sha256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature!, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(payload!, 'base64url').toString()).iss).toBe('123456');
  });

  it('opens a pull request with a token for pull requests on that repo', async () => {
    seen.length = 0;
    const pull = await provider.openPull(link, 'acme/app', { title: 'DEV-1 X', head: 'otterflo/DEV-1-x', base: 'main', body: 'Done.', draft: true }, { userId: 'u1' });
    expect(pull).toMatchObject({ number: 14, state: 'open', draft: true, headRef: 'otterflo/DEV-1-x', baseRef: 'main', merged: false });
    expect(seen[0]!.body).toEqual({ permissions: { pull_requests: 'write' }, repositories: ['app'] });
    expect(seen[1]).toMatchObject({ method: 'POST', path: '/repos/acme/app/pulls', authorization: `token ${'ghs_1'}` });
    expect(await provider.branchExists(link, 'acme/app', 'otterflo/DEV-1-x')).toBe(true);
    expect(await provider.branchExists(link, 'acme/app', 'otterflo/DEV-2-y')).toBe(false);
  });

  it('merges with a token that may only write contents, in one PUT once it knows the method the repo takes', async () => {
    const head = 'c'.repeat(40);
    const message = 'Merged by Otterflo for Alex Morgan.';
    const puts = () => seen.filter((call) => call.method === 'PUT').map((call) => `${call.path} ${call.body.merge_method}`);
    seen.length = 0;
    // The first merge in acme/app finds its method: merge commits aren't allowed there, squash merges are.
    expect(await provider.merge(link, 'acme/app', 14, { sha: head, message }, { userId: 'u1' })).toEqual({ merged: true, sha: 'd'.repeat(40), message: 'Pull Request successfully merged' });
    expect(puts()).toEqual(['/repos/acme/app/pulls/14/merge merge', '/repos/acme/app/pulls/14/merge squash']);
    expect(seen.filter((call) => call.path.endsWith('/access_tokens')).map((call) => call.body)).toEqual([
      { permissions: { contents: 'write' }, repositories: ['app'] },
      { permissions: { contents: 'write' }, repositories: ['app'] },
    ]);
    expect(seen.find((call) => call.method === 'PUT')!.body).toEqual({ sha: head, merge_method: 'merge', commit_message: message });
    expect(seen.some((call) => call.method === 'GET')).toBe(false);

    // From then on squash goes first: one PUT, whether GitHub merges or refuses.
    seen.length = 0;
    expect(await provider.merge(link, 'acme/app', 15, { sha: head, message }, { userId: 'u1' })).toMatchObject({ merged: true });
    expect(await provider.merge(link, 'acme/app', 16, { sha: 'e'.repeat(40), message }, { userId: 'u1' })).toEqual({
      merged: false,
      sha: null,
      message: 'GitHub answered 409: Head branch was modified. Review and try the merge again.',
    });
    expect(await provider.merge(link, 'acme/app', 9, { sha: head, message }, { userId: 'u1' })).toEqual({ merged: false, sha: null, message: 'GitHub answered 405: Pull Request is not mergeable' });
    expect(puts()).toEqual(['/repos/acme/app/pulls/15/merge squash', '/repos/acme/app/pulls/16/merge squash', '/repos/acme/app/pulls/9/merge squash']);

    // Another repo learns its own; a blocked pull request takes one PUT there too, and GitHub's 404 is an error.
    seen.length = 0;
    expect(await provider.merge(link, 'acme/lib', 9, { sha: head, message }, { userId: 'u1' })).toMatchObject({ merged: false, message: 'GitHub answered 405: Pull Request is not mergeable' });
    expect(await provider.merge(link, 'acme/lib', 3, { sha: head, message }, { userId: 'u1' })).toMatchObject({ merged: true });
    expect(puts()).toEqual(['/repos/acme/lib/pulls/9/merge merge', '/repos/acme/lib/pulls/3/merge merge']);
    await expect(provider.merge(link, 'acme/lib', 404, { sha: head, message }, { userId: 'u1' })).rejects.toMatchObject({ status: 404 });
  });

  it("proves who installed the App with their sign-in, then reads the installation", async () => {
    await expect(provider.confirmLink({ installationId: '77', code: 'good' })).resolves.toMatchObject({
      installationId: '77',
      account: { login: 'acme', type: 'Organization' },
      verifiedPerson: true,
    });
    await expect(provider.confirmLink({ installationId: '77' })).rejects.toThrow(/sign-in code/);
    await expect(provider.confirmLink({ installationId: '77', code: 'bad' })).rejects.toBeInstanceOf(ProviderError);
    await expect(provider.confirmLink({ installationId: '404', code: 'good' })).rejects.toThrow(/can't open/);
  });

  it("reads GitHub's webhooks only when they are signed with the App's secret", () => {
    const body = Buffer.from(JSON.stringify({ action: 'closed', installation: { id: 77 } }));
    const headers = { 'x-hub-signature-256': githubSignature('a-webhook-secret-for-tests', body), 'x-github-delivery': 'd-1', 'x-github-event': 'pull_request' };
    expect(provider.readWebhook(headers, body)).toEqual({ deliveryId: 'd-1', event: 'pull_request', payload: { action: 'closed', installation: { id: 77 } } });
    expect(provider.readWebhook({ ...headers, 'x-hub-signature-256': githubSignature('wrong-secret-entirely', body) }, body)).toBeNull();
    expect(provider.readWebhook({ ...headers, 'x-github-delivery': undefined }, body)).toBeNull();
  });

  it('says when GitHub is out of reach, so the caller can try again', async () => {
    const away = new DirectGithubProvider({
      GITHUB_PROVIDER: 'direct',
      GITHUB_APP_ID: '123456',
      GITHUB_APP_PRIVATE_KEY_PATH: undefined,
      GITHUB_API_URL: 'http://127.0.0.1:9',
      GITHUB_URL: 'http://127.0.0.1:9',
    } as unknown as Env);
    expect(away.configured).toBe(false);
    const error = await away.gitUpstream(link, 'acme/app', 'read').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).status).toBe(503);
  });
});
