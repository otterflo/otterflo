import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProviderError } from '../../../github/lib/github-provider.js';
import { DirectGithubOAuth, tokensOf } from '../github-oauth.js';

interface Seen {
  method: string;
  path: string;
  authorization: string | undefined;
  body: any;
}

/** A fake GitHub: the token endpoint (codes and refresh tokens), `/user`, and revoking one token. */
describe("the GitHub App's user authorization against GitHub (direct)", () => {
  const seen: Seen[] = [];
  let server: Server;
  let base: string;
  let oauth: DirectGithubOAuth;
  let tokenAnswer: { status: number; body: unknown } = { status: 200, body: {} };

  const read = (req: IncomingMessage) =>
    new Promise<any>((resolve) => {
      let text = '';
      req.on('data', (chunk) => (text += chunk));
      req.on('end', () => resolve(text ? JSON.parse(text) : null));
    });

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = await read(req);
      seen.push({ method: req.method ?? '', path: req.url ?? '', authorization: req.headers.authorization, body });
      const send = (status: number, value: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(value === undefined ? '' : JSON.stringify(value));
      if (req.url === '/login/oauth/access_token') return send(tokenAnswer.status, tokenAnswer.body);
      if (req.url === '/api/user') {
        if (req.headers.authorization !== 'Bearer ghu_live') return send(401, { message: 'Bad credentials' });
        return send(200, { id: 583231, login: 'alexmorgan', name: 'Alex Morgan', avatar_url: 'https://avatars.example/u/583231' });
      }
      if (req.url === '/api/applications/Iv1.client/token' && req.method === 'DELETE') return send(204, undefined);
      return send(404, { message: 'Not Found' });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    oauth = new DirectGithubOAuth({ webUrl: base, apiUrl: `${base}/api`, clientId: 'Iv1.client', clientSecret: 'client-secret' });
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => {
    seen.length = 0;
  });

  it("sends the browser to GitHub's authorize page with the state, the S256 challenge and the callback", () => {
    const url = new URL(oauth.authorizeUrl({ state: 'state-1', challenge: 'challenge-1', redirectUri: 'https://api.acme.example/v1/me/github/callback' }));
    expect(`${url.origin}${url.pathname}`).toBe(`${base}/login/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'Iv1.client',
      redirect_uri: 'https://api.acme.example/v1/me/github/callback',
      state: 'state-1',
      code_challenge: 'challenge-1',
      code_challenge_method: 'S256',
      allow_signup: 'false',
      prompt: 'select_account',
    });
  });

  it('exchanges the code with the PKCE verifier and keeps when each token ends', async () => {
    tokenAnswer = { status: 200, body: { access_token: 'ghu_live', refresh_token: 'ghr_live', expires_in: 28800, refresh_token_expires_in: 15811200, token_type: 'bearer' } };
    const before = Date.now();
    const tokens = await oauth.exchange({ code: 'code-1', verifier: 'verifier-1', redirectUri: 'https://api.acme.example/v1/me/github/callback' });
    expect(seen[0]).toMatchObject({
      method: 'POST',
      path: '/login/oauth/access_token',
      body: { client_id: 'Iv1.client', client_secret: 'client-secret', code: 'code-1', code_verifier: 'verifier-1', redirect_uri: 'https://api.acme.example/v1/me/github/callback' },
    });
    expect(tokens.accessToken).toBe('ghu_live');
    expect(tokens.refreshToken).toBe('ghr_live');
    expect(tokens.accessExpiresAt!.getTime()).toBeGreaterThanOrEqual(before + 28800_000);
    expect(tokens.refreshExpiresAt!.getTime()).toBeGreaterThanOrEqual(before + 15811200_000);
  });

  it("takes GitHub's refusal, which comes with 200 and `error`, as ProviderError 400", async () => {
    tokenAnswer = { status: 200, body: { error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' } };
    const refused = await oauth.refresh('ghr_old').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ProviderError);
    expect((refused as ProviderError).status).toBe(400);
    expect((refused as ProviderError).transient).toBe(false);
    expect((refused as ProviderError).message).toBe('bad_refresh_token');
    expect(seen[0]!.body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'ghr_old', client_id: 'Iv1.client' });
  });

  it('says GitHub failing is worth trying again', async () => {
    tokenAnswer = { status: 502, body: {} };
    const failed = await oauth.refresh('ghr_old').catch((error: unknown) => error);
    expect((failed as ProviderError).transient).toBe(true);
  });

  it("reads the person's profile", async () => {
    expect(await oauth.user('ghu_live')).toEqual({ id: '583231', login: 'alexmorgan', name: 'Alex Morgan', avatarUrl: 'https://avatars.example/u/583231' });
    const refused = await oauth.user('ghu_revoked').catch((error: unknown) => error);
    expect((refused as ProviderError).status).toBe(401);
  });

  it('revokes the one token with the client id and secret, never the grant', async () => {
    await oauth.revoke('ghu_live');
    expect(seen).toEqual([
      { method: 'DELETE', path: '/api/applications/Iv1.client/token', authorization: `Basic ${Buffer.from('Iv1.client:client-secret').toString('base64')}`, body: { access_token: 'ghu_live' } },
    ]);
    expect(seen.some((call) => call.path.includes('/grant'))).toBe(false);
  });

  it("keeps a token that doesn't expire as it is", () => {
    expect(tokensOf({ access_token: 'ghu_forever' })).toEqual({ accessToken: 'ghu_forever', refreshToken: null, accessExpiresAt: null, refreshExpiresAt: null });
  });
});
