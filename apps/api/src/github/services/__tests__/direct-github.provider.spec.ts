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
