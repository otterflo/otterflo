// The GitHub App's user authorization against GitHub itself (the `direct` provider;
// contracts/github-accounts.md, "Self-hosted: the `direct` provider"): the authorize page, the
// code's exchange with its PKCE verifier, the refresh, the person's profile and revoking one token.
// Tokens are never logged; GitHub's refusals come back as ProviderError. Framework-free.
import type { GithubUserOAuth, GithubUserProfile, GithubUserTokens } from '../../github/lib/github-calls.js';
import { ProviderError } from '../../github/lib/github-provider.js';
import { GITHUB_API_VERSION, GITHUB_JSON, githubMessage } from '../../github/lib/github-rest.js';

export interface DirectOAuthSettings {
  /** `GITHUB_URL`: the authorize page and the token endpoint. */
  webUrl: string;
  /** `GITHUB_API_URL`: `/user` and revoking. */
  apiUrl: string;
  clientId: string;
  clientSecret: string;
}

interface TokenAnswer {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  error?: string;
}

const unreachable = (error: unknown) => new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);

/** A token answer as Otterflo keeps it; `now` is when it was asked for. */
export function tokensOf(answer: TokenAnswer, now = Date.now()): GithubUserTokens {
  if (!answer.access_token) throw new ProviderError(400, answer.error ?? 'GitHub sent no token.');
  const expires = typeof answer.expires_in === 'number' && answer.expires_in > 0;
  const refreshExpires = typeof answer.refresh_token_expires_in === 'number' && answer.refresh_token_expires_in > 0;
  return {
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token ?? null,
    accessExpiresAt: expires ? new Date(now + answer.expires_in! * 1000) : null,
    refreshExpiresAt: answer.refresh_token && refreshExpires ? new Date(now + answer.refresh_token_expires_in! * 1000) : null,
  };
}

export class DirectGithubOAuth implements GithubUserOAuth {
  constructor(private readonly settings: DirectOAuthSettings) {}

  authorizeUrl(input: { state: string; challenge: string; redirectUri: string }): string {
    const params = new URLSearchParams({
      client_id: this.settings.clientId,
      redirect_uri: input.redirectUri,
      state: input.state,
      code_challenge: input.challenge,
      code_challenge_method: 'S256',
      allow_signup: 'false',
      prompt: 'select_account',
    });
    return `${this.settings.webUrl.replace(/\/+$/, '')}/login/oauth/authorize?${params.toString()}`;
  }

  exchange(input: { code: string; verifier: string; redirectUri: string }): Promise<GithubUserTokens> {
    return this.token({ code: input.code, redirect_uri: input.redirectUri, code_verifier: input.verifier });
  }

  refresh(refreshToken: string): Promise<GithubUserTokens> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async user(accessToken: string): Promise<GithubUserProfile> {
    let res: Response;
    try {
      res = await fetch(`${this.settings.apiUrl}/user`, {
        headers: { accept: GITHUB_JSON, 'x-github-api-version': GITHUB_API_VERSION, 'user-agent': 'Otterflo', authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw unreachable(error);
    }
    const text = await res.text();
    if (!res.ok) throw new ProviderError(res.status, githubMessage(res.status, text));
    const user = JSON.parse(text) as { id?: number | string; login?: string; name?: string | null; avatar_url?: string | null };
    if (user.id === undefined || !user.login) throw new ProviderError(502, "GitHub's answer for the person had no id or login.");
    return { id: String(user.id), login: user.login, name: user.name ?? null, avatarUrl: user.avatar_url ?? null };
  }

  /** `DELETE /applications/:client_id/token`: this token alone, never `…/grant`. */
  async revoke(accessToken: string): Promise<void> {
    const basic = Buffer.from(`${this.settings.clientId}:${this.settings.clientSecret}`).toString('base64');
    let res: Response;
    try {
      res = await fetch(`${this.settings.apiUrl}/applications/${encodeURIComponent(this.settings.clientId)}/token`, {
        method: 'DELETE',
        headers: {
          accept: GITHUB_JSON,
          'x-github-api-version': GITHUB_API_VERSION,
          'user-agent': 'Otterflo',
          'content-type': 'application/json',
          authorization: `Basic ${basic}`,
        },
        body: JSON.stringify({ access_token: accessToken }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw unreachable(error);
    }
    const text = await res.text();
    // 404: the token had ended already.
    if (!res.ok && res.status !== 404) throw new ProviderError(res.status, githubMessage(res.status, text));
  }

  /** `POST /login/oauth/access_token`: GitHub answers a refused code or refresh token with 200 and `error`. */
  private async token(params: Record<string, string>): Promise<GithubUserTokens> {
    const asked = Date.now();
    let res: Response;
    try {
      res = await fetch(`${this.settings.webUrl.replace(/\/+$/, '')}/login/oauth/access_token`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Otterflo' },
        body: JSON.stringify({ client_id: this.settings.clientId, client_secret: this.settings.clientSecret, ...params }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw unreachable(error);
    }
    if (res.status >= 500) throw new ProviderError(res.status, `GitHub answered ${res.status}.`);
    const answer = (await res.json().catch(() => ({}))) as TokenAnswer;
    if (!res.ok) throw new ProviderError(res.status, answer.error ?? `GitHub answered ${res.status}.`);
    if (answer.error || !answer.access_token) throw new ProviderError(400, answer.error ?? 'GitHub sent no token.');
    return tokensOf(answer, asked);
  }
}
