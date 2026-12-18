import { readFileSync } from 'node:fs';
import type { KeyObject } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { Injectable } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { appJwt, loadPrivateKey } from '../lib/app-jwt.js';
import {
  basicTokenAuthorization,
  type GithubLink,
  type GithubProvider,
  type GitUpstream,
  type LinkInfo,
  ProviderError,
  resolveGithubProvider,
  type WebhookDelivery,
} from '../lib/github-provider.js';
import {
  GITHUB_API_VERSION,
  GITHUB_JSON,
  GithubRest,
  githubMessage,
  LOG_TAIL_BYTES,
  type RestAnswer,
  type RestRequest,
  type TokenPermissions,
  WORKFLOWS_WRITE,
} from '../lib/github-rest.js';
import { SIGNATURE_HEADER, verifyGithubSignature } from '../lib/webhook-signature.js';
import { type PersonCredential, ProviderCalls, type RawGithubAnswer, type RawGithubRequest } from '../lib/github-calls.js';
import type { PersonActor } from '../lib/github-actor.js';

/** How long an installation that refused optional permissions (Workflows, not accepted yet) is minted tokens without them. */
const OPTIONAL_REFUSED_MS = 10 * 60_000;

/** Where GitHub keeps Actions logs: a job's log redirect is followed only to these (https). */
const LOG_HOSTS = ['.actions.githubusercontent.com', '.blob.core.windows.net'];

/** A log is read to its end, keeping its tail, for at most this many bytes. */
const LOG_READ_MAX = 64 * 1024 * 1024;

/** GitHub's answer when a token asks for a permission the installation hasn't accepted. */
const notGranted = (error: unknown) => error instanceof ProviderError && error.status === 422 && /not granted/i.test(error.message);

/** The header a delivery's id comes in. */
const DELIVERY_HEADER = 'x-github-delivery';
const EVENT_HEADER = 'x-github-event';

const header = (headers: IncomingHttpHeaders, name: string): string | undefined => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** GitHub's own webhook headers and signature: the direct and fake providers read them alike. */
export function readGithubWebhook(secret: string | undefined, headers: IncomingHttpHeaders, body: Buffer): WebhookDelivery | null {
  if (!secret || !verifyGithubSignature(secret, body, headers[SIGNATURE_HEADER])) return null;
  const deliveryId = header(headers, DELIVERY_HEADER)?.trim();
  const event = header(headers, EVENT_HEADER)?.trim();
  if (!deliveryId || !event || deliveryId.length > 200 || event.length > 100) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  return { deliveryId, event, payload: payload as Record<string, unknown> };
}

/**
 * The direct provider (contracts/github.md, "Providers"): this server's own GitHub App, for
 * self-hosting. It acts as the App: installation tokens minted from the App's JWT, one repo and
 * only the permissions a call needs at a time, never stored. Its REST calls and reads are
 * GithubRest's, sent straight to GitHub (`send`); the cloud provider sends the same calls through
 * Otterflo Cloud. `GITHUB_API_URL` points its unit tests at a fake GitHub.
 */
@Injectable()
export class DirectGithubProvider extends GithubRest implements GithubProvider {
  readonly id = 'direct' as const;
  readonly actsAs = 'app' as const;
  private readonly key: KeyObject | null = null;
  private readonly apiUrl: string;
  private readonly webUrl: string;
  /** Installation tokens without write access, until 5 minutes before they expire. */
  private readonly readTokens = new Map<string, { token: string; expiresAt: string }>();
  /** Installations that refused optional permissions (`<installation>|<names>`), until when (ms): their tokens are minted without them. */
  private readonly refusedOptional = new Map<string, number>();
  /** Calls as a person (their own token) or the App (contracts/github-accounts.md, "Calls as a person or the App"). */
  readonly calls: ProviderCalls;

  constructor(@InjectEnv() private readonly env: Env) {
    super();
    this.apiUrl = env.GITHUB_API_URL;
    this.webUrl = env.GITHUB_URL;
    this.calls = new DirectCalls(this, this.apiUrl);
    if (env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY_PATH && resolveGithubProvider(env) === 'direct') {
      let pem: string;
      try {
        pem = readFileSync(env.GITHUB_APP_PRIVATE_KEY_PATH, 'utf8');
      } catch (error) {
        throw new Error(`GITHUB_APP_PRIVATE_KEY_PATH can't be read (${error instanceof Error ? error.message : String(error)}).`);
      }
      this.key = loadPrivateKey(pem);
    }
  }

  get configured(): boolean {
    return !!this.key && !!this.env.GITHUB_APP_ID && !!this.env.GITHUB_WEBHOOK_SECRET;
  }

  async isConfigured(): Promise<boolean> {
    return this.configured;
  }

  async installUrl(input: { state: string }): Promise<string> {
    const slug = this.env.GITHUB_APP_SLUG;
    if (!slug) throw new ProviderError(503, "GitHub's install link needs GITHUB_APP_SLUG, the App's name in its URL.");
    return `${this.webUrl}/apps/${slug}/installations/new?state=${encodeURIComponent(input.state)}`;
  }

  async confirmLink(input: { installationId: string; code?: string }): Promise<LinkInfo & { verifiedPerson: boolean }> {
    let verifiedPerson = false;
    if (this.env.GITHUB_CLIENT_ID && this.env.GITHUB_CLIENT_SECRET) {
      if (!input.code) throw new ProviderError(400, 'GitHub sent no sign-in code. Turn on "Request user authorization (OAuth) during installation" for the App.');
      const mine = await this.userInstallationIds(input.code);
      if (!mine.has(input.installationId)) throw new ProviderError(403, "Your GitHub account can't open that installation.");
      verifiedPerson = true;
    }
    const info = await this.call<{ id: number; account: { login: string; type: string }; repository_selection: string; suspended_at: string | null }>(
      'GET',
      `/app/installations/${encodeURIComponent(input.installationId)}`,
      { jwt: true },
    );
    return {
      installationId: String(info.id),
      account: { login: info.account.login, type: info.account.type },
      repositorySelection: info.repository_selection,
      suspended: !!info.suspended_at,
      verifiedPerson,
    };
  }

  /**
   * GitHub, with an installation token for that repo: a push's asks for Workflows too, so a push
   * that changes `.github/workflows` goes through (contracts/github.md, "Tokens").
   */
  async gitUpstream(link: GithubLink, repo: string, access: 'read' | 'write'): Promise<GitUpstream> {
    const { token, expiresAt } = await this.installationToken(link.installationId, { contents: access }, repo, access === 'write' ? WORKFLOWS_WRITE : undefined);
    return { url: `${this.webUrl}/${repo}.git`, authorization: basicTokenAuthorization(token), expiresAt };
  }

  readWebhook(headers: IncomingHttpHeaders, body: Buffer): WebhookDelivery | null {
    return readGithubWebhook(this.env.GITHUB_WEBHOOK_SECRET, headers, body);
  }

  // --- GitHub's REST API ---------------------------------------------------------------------

  /** One REST call straight to GitHub, with an installation token for that repo and those permissions alone. */
  protected async send(link: GithubLink, request: RestRequest): Promise<RestAnswer> {
    const { token } = await this.installationToken(link.installationId, request.permissions, request.repo, request.optional);
    const headers: Record<string, string> = {
      accept: request.accept ?? GITHUB_JSON,
      'x-github-api-version': GITHUB_API_VERSION,
      'user-agent': 'Otterflo',
      authorization: `token ${token}`,
    };
    if (request.ifNoneMatch) headers['if-none-match'] = request.ifNoneMatch;
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(`${this.apiUrl}${request.path}`, {
        method: request.method,
        headers,
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        signal: AbortSignal.timeout(request.timeoutMs ?? 15_000),
        // A job's log redirects to where it is kept: followed below, without GitHub's token.
        ...(request.logTail ? { redirect: 'manual' as const } : {}),
      });
    } catch (error) {
      throw new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (request.logTail) return this.logTail(res, request.timeoutMs ?? 30_000);
    if (request.maxBytes === undefined) return { status: res.status, headers: res.headers, text: await res.text() };
    const bytes = await firstBytes(res, request.maxBytes + 1);
    return { status: res.status, headers: res.headers, text: '', bytes };
  }

  /**
   * A job's log (contracts/github.md, "Logs of failing checks"): GitHub's redirect is followed once,
   * only to GitHub's log hosts (or GitHub's API itself, for tests), with no credentials, asking for
   * the last LOG_TAIL_BYTES; a server that sends the whole log is read to its end (at most
   * LOG_READ_MAX), keeping its tail.
   */
  private async logTail(res: Response, timeoutMs: number): Promise<RestAnswer> {
    if (res.status < 300 || res.status >= 400) {
      const bytes = res.status >= 200 && res.status < 300 ? await lastBytes(res, LOG_TAIL_BYTES + 1) : (await res.body?.cancel().catch(() => undefined), Buffer.alloc(0));
      return { status: res.status, headers: res.headers, text: '', bytes };
    }
    const location = res.headers.get('location');
    await res.body?.cancel().catch(() => undefined);
    let target: URL;
    try {
      target = new URL(location ?? '', this.apiUrl);
    } catch {
      return { status: 404, headers: res.headers, text: '' };
    }
    const own = target.origin === new URL(this.apiUrl).origin;
    if (!own && (target.protocol !== 'https:' || !LOG_HOSTS.some((host) => target.hostname.endsWith(host)))) return { status: 404, headers: res.headers, text: '' };
    let log: Response;
    try {
      log = await fetch(target, { headers: { range: `bytes=-${LOG_TAIL_BYTES}`, 'user-agent': 'Otterflo' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new ProviderError(0, `GitHub's log can't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (log.status !== 200 && log.status !== 206) {
      await log.body?.cancel().catch(() => undefined);
      return { status: log.status, headers: res.headers, text: '' };
    }
    // A whole log longer than the tail, or a range that started past the log's beginning, was cut.
    const range = /\/(\d+)$/.exec(log.headers.get('content-range') ?? '');
    const bytes = await lastBytes(log, LOG_TAIL_BYTES + 1);
    const cut = log.status === 206 ? !!range && Number(range[1]) > bytes.length : bytes.length > LOG_TAIL_BYTES;
    return { status: 200, headers: new Headers({ 'otterflo-log-truncated': cut ? 'true' : 'false' }), text: '', bytes: bytes.subarray(Math.max(0, bytes.length - LOG_TAIL_BYTES)) };
  }

  private jwt(): string {
    if (!this.configured) throw new ProviderError(503, "GitHub isn't set up on this server.");
    return appJwt(this.env.GITHUB_APP_ID!, this.key!);
  }

  /**
   * An installation token for one repo (by its name, without the owner) or, without `repo`, for
   * the installation's repositories, with only `permissions`, and `optional` too while the
   * installation has accepted them: GitHub refuses (422) a token that asks for a permission the
   * App gained after the installation was made, until its owner accepts it on GitHub. Such an
   * installation is minted tokens without them for OPTIONAL_REFUSED_MS. It lives an hour.
   */
  private async installationToken(
    installationId: string,
    permissions: TokenPermissions,
    repo?: string,
    optional?: TokenPermissions,
  ): Promise<{ token: string; expiresAt: string }> {
    // Kept by the permissions asked: a refused Workflows says nothing of Checks.
    const refusedKey = `${installationId}|${Object.keys(optional ?? {}).sort().join(',')}`;
    if (optional && Object.keys(optional).length && (this.refusedOptional.get(refusedKey) ?? 0) <= Date.now()) {
      try {
        return await this.mintToken(installationId, { ...optional, ...permissions }, repo);
      } catch (error) {
        if (!notGranted(error)) throw error;
        if (this.refusedOptional.size > 1000) this.refusedOptional.clear();
        this.refusedOptional.set(refusedKey, Date.now() + OPTIONAL_REFUSED_MS);
      }
    }
    return this.mintToken(installationId, permissions, repo);
  }

  private async mintToken(installationId: string, permissions: TokenPermissions, repo?: string): Promise<{ token: string; expiresAt: string }> {
    // Tokens that only read are kept until 5 minutes before they expire: a read costs one call.
    const reads = Object.values(permissions).every((access) => access === 'read');
    const key = `${installationId}|${repo?.toLowerCase() ?? '*'}|${JSON.stringify(Object.entries(permissions).sort())}`;
    const kept = reads ? this.readTokens.get(key) : undefined;
    if (kept && Date.parse(kept.expiresAt) - Date.now() > 5 * 60_000) return kept;
    const body: Record<string, unknown> = { permissions };
    if (repo) body.repositories = [repo.split('/')[1]];
    const answer = await this.call<{ token: string; expires_at: string }>(
      'POST',
      `/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
      { jwt: true },
      body,
    );
    const minted = { token: answer.token, expiresAt: answer.expires_at };
    if (reads) {
      if (this.readTokens.size > 1000) this.readTokens.clear();
      this.readTokens.set(key, minted);
    }
    return minted;
  }

  /** One call as the App (its JWT) or with a user's token: a 2xx answer's JSON, else ProviderError (status 0: unreachable). */
  private async call<T>(method: string, path: string, auth: { jwt?: true; token?: string }, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      accept: GITHUB_JSON,
      'x-github-api-version': GITHUB_API_VERSION,
      'user-agent': 'Otterflo',
    };
    if (auth.jwt) headers.authorization = `Bearer ${this.jwt()}`;
    else if (auth.token) headers.authorization = `token ${auth.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(`${this.apiUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    } catch (error) {
      throw new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    const text = await res.text();
    if (!res.ok) throw new ProviderError(res.status, githubMessage(res.status, text));
    return (text ? JSON.parse(text) : null) as T;
  }

  /** The installations the person who signed in to GitHub can open: their OAuth `code` becomes a user token for that one question. */
  private async userInstallationIds(code: string): Promise<Set<string>> {
    let res: Response;
    try {
      res = await fetch(`${this.webUrl}/login/oauth/access_token`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Otterflo' },
        body: JSON.stringify({ client_id: this.env.GITHUB_CLIENT_ID, client_secret: this.env.GITHUB_CLIENT_SECRET, code }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    const answer = (await res.json().catch(() => ({}))) as { access_token?: string };
    if (!res.ok || !answer.access_token) throw new ProviderError(400, "GitHub didn't accept the sign-in code.");
    const ids = new Set<string>();
    for (let page = 1; page <= 10; page += 1) {
      const listed = await this.call<{ installations: Array<{ id: number }> }>('GET', `/user/installations?per_page=100&page=${page}`, { token: answer.access_token });
      for (const installation of listed.installations) ids.add(String(installation.id));
      if (listed.installations.length < 100) break;
    }
    return ids;
  }
}

/**
 * The direct provider's GithubCalls: as the App, an installation token for that repo alone with
 * the call's permissions (as every REST call mints them); as a person, their own token, straight to
 * `GITHUB_API_URL`.
 */
class DirectCalls extends ProviderCalls {
  constructor(
    private readonly provider: DirectGithubProvider,
    private readonly apiUrl: string,
  ) {
    super();
  }

  protected async sendAsApp(link: GithubLink, request: RawGithubRequest): Promise<RawGithubAnswer> {
    const answer = await this.provider.sendAsApp(link, {
      method: request.method,
      path: request.path,
      permissions: request.permissions,
      ...(request.optional ? { optional: request.optional } : {}),
      ...(request.repo ? { repo: request.repo } : {}),
      ...(request.etag ? { ifNoneMatch: request.etag } : {}),
      ...(request.body !== undefined ? { body: request.body } : {}),
    });
    return { status: answer.status, headers: answer.headers, text: answer.text };
  }

  protected async sendAsPerson(_link: GithubLink, _actor: PersonActor, credential: PersonCredential, request: RawGithubRequest): Promise<RawGithubAnswer> {
    if (credential.kind !== 'token') throw new ProviderError(500, 'A direct call as a person needs their token.');
    return sendWithUserToken(this.apiUrl, credential.token, request);
  }
}

/** One call to GitHub's API with a person's own token (`Authorization: Bearer ghu_…`), any status. Never logs the token. */
export async function sendWithUserToken(apiUrl: string, token: string, request: RawGithubRequest): Promise<RawGithubAnswer> {
  const headers: Record<string, string> = {
    accept: GITHUB_JSON,
    'x-github-api-version': GITHUB_API_VERSION,
    'user-agent': 'Otterflo',
    authorization: `Bearer ${token}`,
  };
  if (request.etag) headers['if-none-match'] = request.etag;
  if (request.body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${apiUrl}${request.path}`, {
      method: request.method,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);
  }
  return { status: res.status, headers: res.headers, text: await res.text() };
}

/** A body's last `keep` bytes, read to its end but never past LOG_READ_MAX. */
async function lastBytes(res: Response, keep: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let kept = 0;
  let read = 0;
  const reader = res.body.getReader();
  while (read < LOG_READ_MAX) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    read += chunk.length;
    chunks.push(chunk);
    kept += chunk.length;
    while (chunks.length > 1 && kept - chunks[0]!.length >= keep) kept -= chunks.shift()!.length;
  }
  await reader.cancel().catch(() => undefined);
  const all = Buffer.concat(chunks);
  return all.subarray(Math.max(0, all.length - keep));
}

/** A body's first `limit` bytes: what is past them is never read. */
async function firstBytes(res: Response, limit: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let length = 0;
  const reader = res.body.getReader();
  while (length < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    length += value.length;
  }
  await reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).subarray(0, limit);
}
