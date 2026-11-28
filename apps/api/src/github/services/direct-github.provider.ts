import { readFileSync } from 'node:fs';
import type { KeyObject } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { Injectable } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { appJwt, loadPrivateKey } from '../lib/app-jwt.js';
import {
  type ActingFor,
  basicTokenAuthorization,
  type BranchInfo,
  type CheckInfo,
  checkFromGithub,
  type CommitInfo,
  type CompareInfo,
  type FileBytes,
  type FolderEntryInfo,
  type GithubLink,
  type GithubProvider,
  type GithubReads,
  type GitUpstream,
  type LinkInfo,
  ProviderError,
  type PullDetails,
  pullDetailsFromGithub,
  type PullInfo,
  pullFromGithub,
  type RepoInfo,
  type WebhookDelivery,
} from '../lib/github-provider.js';
import { clockUtc, FIXED_MS, FRESH_MS, RateLimits, RestCache } from '../lib/rest-cache.js';
import { SIGNATURE_HEADER, verifyGithubSignature } from '../lib/webhook-signature.js';

/** Repository permissions an installation token asks for: only what its call needs. */
type TokenPermissions = Partial<Record<'contents' | 'pull_requests' | 'checks' | 'metadata' | 'issues', 'read' | 'write'>>;

interface GithubRepo {
  id: number;
  full_name: string;
  private: boolean;
  default_branch: string;
  description?: string | null;
  language?: string | null;
  pushed_at?: string | null;
}

const repoInfo = (repo: GithubRepo): RepoInfo => ({
  id: String(repo.id),
  repo: repo.full_name,
  private: repo.private,
  defaultBranch: repo.default_branch,
  description: repo.description ?? null,
  language: repo.language ?? null,
  pushedAt: repo.pushed_at ?? null,
});

/** A path in a REST URL: each name encoded, the slashes kept. */
const urlPath = (path: string) => path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
const isSha = (ref: string) => /^[0-9a-f]{40}$/.test(ref);

/** A GitHub contents answer for one item. */
interface GithubContent {
  type: 'file' | 'dir' | 'symlink' | 'submodule';
  name: string;
  path: string;
  size: number;
  content?: string;
  encoding?: string;
}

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
 * The direct provider (contracts/github.md, "Providers"): Otterflo's own GitHub App, for
 * self-hosting. It acts as the App: installation tokens minted from the App's JWT, one repo and
 * only the permissions a call needs at a time, never stored. `GITHUB_API_URL` points its unit
 * tests at a fake GitHub.
 */
@Injectable()
export class DirectGithubProvider implements GithubProvider, GithubReads {
  readonly id = 'direct' as const;
  readonly actsAs = 'app' as const;
  private readonly key: KeyObject | null = null;
  private readonly apiUrl: string;
  private readonly webUrl: string;
  /** GET answers with their ETags (contracts/github.md, "Where reads come from"). */
  readonly cache = new RestCache();
  readonly limits = new RateLimits();
  /** Installation tokens without write access, until 5 minutes before they expire. */
  private readonly readTokens = new Map<string, { token: string; expiresAt: string }>();

  constructor(@InjectEnv() private readonly env: Env) {
    this.apiUrl = env.GITHUB_API_URL;
    this.webUrl = env.GITHUB_URL;
    if (env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY_PATH && (env.GITHUB_PROVIDER ?? 'direct') === 'direct') {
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

  installUrl(state: string): string {
    const slug = this.env.GITHUB_APP_SLUG;
    if (!slug) throw new ProviderError(503, "GitHub's install link needs GITHUB_APP_SLUG, the App's name in its URL.");
    return `${this.webUrl}/apps/${slug}/installations/new?state=${encodeURIComponent(state)}`;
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

  async gitUpstream(link: GithubLink, repo: string, access: 'read' | 'write'): Promise<GitUpstream> {
    const { token, expiresAt } = await this.installationToken(link.installationId, { contents: access }, repo);
    return { url: `${this.webUrl}/${repo}.git`, authorization: basicTokenAuthorization(token), expiresAt };
  }

  async repositories(link: GithubLink, max: number): Promise<RepoInfo[]> {
    const { token } = await this.installationToken(link.installationId, { metadata: 'read' });
    const found: GithubRepo[] = [];
    for (let page = 1; found.length < max; page += 1) {
      const answer = await this.call<{ repositories: GithubRepo[] }>('GET', `/installation/repositories?per_page=100&page=${page}`, { token });
      found.push(...answer.repositories);
      if (answer.repositories.length < 100) break;
    }
    return found
      .slice(0, max)
      .map(repoInfo)
      .sort((a, b) => a.repo.localeCompare(b.repo));
  }

  async repository(link: GithubLink, repo: string): Promise<RepoInfo> {
    const { token } = await this.installationToken(link.installationId, { metadata: 'read' }, repo);
    return repoInfo(await this.call<GithubRepo>('GET', `/repos/${repo}`, { token }));
  }

  async branchExists(link: GithubLink, repo: string, branch: string): Promise<boolean> {
    const { token } = await this.installationToken(link.installationId, { contents: 'read' }, repo);
    try {
      await this.call('GET', `/repos/${repo}/branches/${branch.split('/').map(encodeURIComponent).join('/')}`, { token });
      return true;
    } catch (error) {
      if (error instanceof ProviderError && error.status === 404) return false;
      throw error;
    }
  }

  async openPullFrom(link: GithubLink, repo: string, branch: string): Promise<PullInfo | null> {
    const { token } = await this.installationToken(link.installationId, { pull_requests: 'read' }, repo);
    const owner = repo.split('/')[0]!;
    const pulls = await this.call<Parameters<typeof pullFromGithub>[0][]>(
      'GET',
      `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`,
      { token },
    );
    return pulls[0] ? pullFromGithub(pulls[0]) : null;
  }

  /** As the App: the pull request shows as the App's bot, whoever the run's person is. */
  async openPull(link: GithubLink, repo: string, input: { title: string; head: string; base: string; body: string; draft: boolean }, _actingFor?: ActingFor): Promise<PullInfo> {
    const { token } = await this.installationToken(link.installationId, { pull_requests: 'write' }, repo);
    return pullFromGithub(await this.call('POST', `/repos/${repo}/pulls`, { token }, input));
  }

  async checks(link: GithubLink, repo: string, ref: string): Promise<CheckInfo[]> {
    const answer = await this.get<{ check_runs: Array<Parameters<typeof checkFromGithub>[0]> }>(
      link,
      repo,
      { checks: 'read' },
      `/repos/${repo}/commits/${encodeURIComponent(ref)}/check-runs?per_page=100`,
      FRESH_MS,
    );
    return answer.check_runs.map(checkFromGithub);
  }

  // --- reads (contracts/github.md, "Reads"): REST, for when no runner's mirror answers ----------

  async commitOf(link: GithubLink, repo: string, ref: string): Promise<string> {
    if (isSha(ref)) return ref;
    const sha = await this.get<string>(link, repo, { contents: 'read' }, `/repos/${repo}/commits/${encodeURIComponent(ref)}`, FRESH_MS, 'application/vnd.github.sha');
    return sha.trim();
  }

  async branches(link: GithubLink, repo: string, max: number): Promise<BranchInfo[]> {
    const found: BranchInfo[] = [];
    for (let page = 1; found.length < max && page <= 10; page += 1) {
      const answer = await this.get<Array<{ name: string; commit: { sha: string } }>>(link, repo, { contents: 'read' }, `/repos/${repo}/branches?per_page=100&page=${page}`, FRESH_MS);
      found.push(...answer.map((branch) => ({ name: branch.name, sha: branch.commit.sha })));
      if (answer.length < 100) break;
    }
    return found.slice(0, max);
  }

  async listPulls(link: GithubLink, repo: string, state: 'open' | 'closed' | 'all', max: number): Promise<PullDetails[]> {
    const answer = await this.get<Array<Parameters<typeof pullDetailsFromGithub>[0]>>(
      link,
      repo,
      { pull_requests: 'read' },
      `/repos/${repo}/pulls?state=${state}&sort=created&direction=desc&per_page=${Math.min(Math.max(max, 1), 100)}`,
      FRESH_MS,
    );
    return answer.slice(0, max).map(pullDetailsFromGithub);
  }

  async folder(link: GithubLink, repo: string, sha: string, path: string): Promise<FolderEntryInfo[]> {
    const answer = await this.get<GithubContent | GithubContent[]>(link, repo, { contents: 'read' }, `/repos/${repo}/contents/${urlPath(path)}?ref=${sha}`, FIXED_MS);
    if (!Array.isArray(answer)) throw new ProviderError(404, `${path} is a file, not a folder.`);
    return answer.map((item) => ({
      name: item.name,
      path: item.path,
      kind: item.type === 'dir' ? 'folder' : 'file',
      size: item.type === 'file' || item.type === 'symlink' ? item.size : null,
    }));
  }

  async lastCommit(link: GithubLink, repo: string, sha: string, path: string): Promise<CommitInfo | null> {
    const query = `sha=${sha}&per_page=1${path ? `&path=${encodeURIComponent(path)}` : ''}`;
    const answer = await this.get<Array<{ sha: string; commit: { message: string; author: { name: string; date: string } | null } }>>(
      link,
      repo,
      { contents: 'read' },
      `/repos/${repo}/commits?${query}`,
      FIXED_MS,
    );
    const commit = answer[0];
    if (!commit) return null;
    return { sha: commit.sha, message: commit.commit.message.split('\n')[0]!.slice(0, 200), author: commit.commit.author?.name ?? '', date: commit.commit.author?.date ?? '' };
  }

  async file(link: GithubLink, repo: string, sha: string, path: string, maxBytes: number): Promise<FileBytes> {
    const answer = await this.get<GithubContent | GithubContent[]>(link, repo, { contents: 'read' }, `/repos/${repo}/contents/${urlPath(path)}?ref=${sha}`, FIXED_MS);
    if (Array.isArray(answer) || answer.type === 'dir') throw new ProviderError(404, `${path} is a folder, not a file.`);
    if (answer.type === 'submodule') return { size: 0, bytes: Buffer.alloc(0), truncated: false };
    if (answer.encoding === 'base64' && typeof answer.content === 'string' && (answer.content || answer.size === 0)) {
      const bytes = Buffer.from(answer.content, 'base64');
      return { size: answer.size, bytes: bytes.subarray(0, maxBytes), truncated: bytes.length > maxBytes };
    }
    // Over 1 MB GitHub leaves the content out: its first bytes, raw, and no more.
    const bytes = await this.rawStart(link, repo, `/repos/${repo}/contents/${urlPath(path)}?ref=${sha}`, maxBytes);
    return { size: answer.size, bytes, truncated: answer.size > bytes.length };
  }

  async compare(link: GithubLink, repo: string, base: string, head: string): Promise<CompareInfo> {
    const answer = await this.get<{ ahead_by: number; behind_by: number; files?: Array<{ filename: string; status: string; patch?: string }> }>(
      link,
      repo,
      { contents: 'read' },
      `/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
      isSha(base) && isSha(head) ? FIXED_MS : FRESH_MS,
    );
    return {
      aheadBy: answer.ahead_by,
      behindBy: answer.behind_by,
      files: (answer.files ?? []).map((file) => ({
        path: file.filename,
        status: file.status === 'added' || file.status === 'removed' || file.status === 'renamed' ? file.status : 'modified',
        patch: file.patch ?? null,
      })),
    };
  }

  async comment(link: GithubLink, repo: string, number: number, body: string, _actingFor: ActingFor): Promise<void> {
    const { token } = await this.installationToken(link.installationId, { pull_requests: 'write' }, repo);
    await this.call('POST', `/repos/${repo}/issues/${number}/comments`, { token }, { body });
  }

  readWebhook(headers: IncomingHttpHeaders, body: Buffer): WebhookDelivery | null {
    return readGithubWebhook(this.env.GITHUB_WEBHOOK_SECRET, headers, body);
  }

  // --- GitHub's REST API ---------------------------------------------------------------------

  private jwt(): string {
    if (!this.configured) throw new ProviderError(503, "GitHub isn't set up on this server.");
    return appJwt(this.env.GITHUB_APP_ID!, this.key!);
  }

  /**
   * An installation token for one repo (by its name, without the owner) or, without `repo`, for
   * the installation's repositories, with only `permissions`. It lives an hour.
   */
  private async installationToken(installationId: string, permissions: TokenPermissions, repo?: string): Promise<{ token: string; expiresAt: string }> {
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

  /**
   * A GET for a read, kept with its ETag (contracts/github.md, "Where reads come from"): a kept
   * answer is used for `keepMs`, then asked again with `If-None-Match` (GitHub's 304 doesn't count
   * against its rate limit). While the installation's rate limit is used up, or GitHub is out of
   * reach, a kept answer is used however old it is.
   */
  private async get<T>(link: GithubLink, repo: string, permissions: TokenPermissions, path: string, keepMs: number, accept = 'application/vnd.github+json'): Promise<T> {
    const key = `${link.installationId} ${accept} ${path}`;
    const parse = (body: string): T => (accept === 'application/vnd.github+json' ? (JSON.parse(body) as T) : (body as T));
    const fresh = this.cache.fresh(key);
    if (fresh) return parse(fresh.body);
    const kept = this.cache.get(key);
    const held = this.limits.heldUntil(link.installationId);
    if (held) {
      if (kept) return parse(kept.body);
      throw new ProviderError(429, `GitHub's rate limit for ${repo} is used up until ${clockUtc(held)}. Try again then.`);
    }
    let res: Response;
    try {
      const { token } = await this.installationToken(link.installationId, permissions, repo);
      const headers: Record<string, string> = { accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'Otterflo', authorization: `token ${token}` };
      if (kept?.etag) headers['if-none-match'] = kept.etag;
      res = await fetch(`${this.apiUrl}${path}`, { headers, signal: AbortSignal.timeout(15_000) });
    } catch (error) {
      if (kept && (!(error instanceof ProviderError) || error.transient)) return parse(kept.body);
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    this.limits.note(link.installationId, res.status, res.headers);
    if (res.status === 304 && kept) {
      await res.body?.cancel();
      return parse(this.cache.renew(key, keepMs)!.body);
    }
    const text = await res.text();
    if (res.ok) return parse(this.cache.set(key, res.headers.get('etag'), text, keepMs).body);
    if (RateLimits.refused(res.status, res.headers)) {
      if (kept) return parse(kept.body);
      throw new ProviderError(429, `GitHub's rate limit for ${repo} is used up until ${clockUtc(this.limits.heldUntil(link.installationId) ?? Date.now() + 60_000)}. Try again then.`);
    }
    if (res.status >= 500 && kept) return parse(kept.body);
    let message = `GitHub answered ${res.status}.`;
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed.message) message = `GitHub answered ${res.status}: ${parsed.message}`;
    } catch {
      // Not JSON: the status says enough.
    }
    throw new ProviderError(res.status, message);
  }

  /** A file's first `maxBytes`, raw: what is past them is never read. */
  private async rawStart(link: GithubLink, repo: string, path: string, maxBytes: number): Promise<Buffer> {
    const { token } = await this.installationToken(link.installationId, { contents: 'read' }, repo);
    let res: Response;
    try {
      res = await fetch(`${this.apiUrl}${path}`, {
        headers: { accept: 'application/vnd.github.raw+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'Otterflo', authorization: `token ${token}` },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    this.limits.note(link.installationId, res.status, res.headers);
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new ProviderError(res.status, `GitHub answered ${res.status}.`);
    }
    const chunks: Buffer[] = [];
    let length = 0;
    const reader = res.body.getReader();
    while (length <= maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      length += value.length;
    }
    await reader.cancel().catch(() => undefined);
    return Buffer.concat(chunks).subarray(0, maxBytes);
  }

  /** One call: a 2xx answer's JSON, else ProviderError (status 0: unreachable). */
  private async call<T>(method: string, path: string, auth: { jwt?: true; token?: string }, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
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
    if (!res.ok) {
      let message = `GitHub answered ${res.status}.`;
      try {
        const parsed = JSON.parse(text) as { message?: string };
        if (parsed.message) message = `GitHub answered ${res.status}: ${parsed.message}`;
      } catch {
        // Not JSON: the status says enough.
      }
      throw new ProviderError(res.status, message);
    }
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
