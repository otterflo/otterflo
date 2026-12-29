// GitHub's REST calls Otterflo makes (contracts/github.md, "Providers", seam (b), and "Reads"),
// written once for every provider that reaches GitHub's REST API: the direct provider sends them
// to GitHub with an installation token it mints; the cloud provider sends the same calls through
// Otterflo Cloud's pass-through, which mints the token and answers GitHub's answer as it is
// (contracts/cloud-services.md, "The three seams"). Only `send` differs: the mapping, the ETag
// cache and the rate-limit reading are shared. Framework-free.
import {
  type ActingFor,
  type BranchInfo,
  type CheckInfo,
  checkFromGithub,
  type JobLog,
  type CommitInfo,
  type CompareInfo,
  type FileBytes,
  type FolderEntryInfo,
  type GithubLink,
  type GithubReads,
  type MergeResult,
  ProviderError,
  type PullState,
  type PullDetails,
  pullDetailsFromGithub,
  type PullInfo,
  pullFromGithub,
  type RepoInfo,
  statusFromGithub,
} from './github-provider.js';
import { clockUtc, FIXED_MS, FRESH_MS, RateLimits, RestCache, SPARE_CALLS_FLOOR } from './rest-cache.js';

/** Repository permissions an installation token asks for: only what its call needs. */
export type TokenPermissions = Partial<
  Record<'contents' | 'pull_requests' | 'checks' | 'metadata' | 'issues' | 'statuses' | 'actions' | 'workflows', 'read' | 'write'>
>;

/**
 * Asked with a push or a merge: changing `.github/workflows` needs it. An installation that hasn't
 * accepted the App's Workflows permission yet gets its token without it (contracts/github.md, "Tokens").
 */
export const WORKFLOWS_WRITE: TokenPermissions = { workflows: 'write' };

/** At most this many pages of 100 check runs, and of 100 commit statuses, on one commit. */
export const CHECK_PAGES = 10;

/** A job's log is read to its last this many bytes (contracts/github.md, "Logs of failing checks"). */
export const LOG_TAIL_BYTES = 64 * 1024;

/** One REST call, as both providers send it. */
export interface RestRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** GitHub's path and query: `/repos/acme/app/pulls?state=open`. */
  path: string;
  /** What an installation token for it needs (the direct provider mints one; the cloud mints its own). */
  permissions: TokenPermissions;
  /**
   * Permissions asked with `permissions` when the installation has them: one that hasn't accepted
   * them yet gets a token without (the direct provider; the cloud decides its own).
   */
  optional?: TokenPermissions;
  /**
   * A job's log: GitHub answers with a redirect to where the log is kept, which is followed without
   * GitHub's token, and only the log's last `LOG_TAIL_BYTES` are read (`bytes`).
   */
  logTail?: true;
  /** The repo it is about (`owner/name`): its token is narrowed to it. */
  repo?: string;
  accept?: string;
  ifNoneMatch?: string;
  body?: unknown;
  timeoutMs?: number;
  /** Read only the answer's first bytes (a raw file over 1 MB). */
  maxBytes?: number;
}

/** GitHub's answer, any status. Throwing ProviderError is for when there is none (status 0) or the provider refused. */
export interface RestAnswer {
  status: number;
  headers: { get(name: string): string | null };
  text: string;
  /** With `maxBytes`: the first bytes (at most `maxBytes` + 1). */
  bytes?: Buffer;
}

export const GITHUB_JSON = 'application/vnd.github+json';
export const GITHUB_API_VERSION = '2022-11-28';

interface GithubRepo {
  id: number;
  full_name: string;
  private: boolean;
  default_branch: string;
  description?: string | null;
  language?: string | null;
  pushed_at?: string | null;
}

/** GitHub's merge methods, in the order Otterflo tries them in a repo whose own isn't known yet: GitHub's default first. */
const MERGE_METHODS = ['merge', 'squash', 'rebase'] as const;
type MergeMethod = (typeof MERGE_METHODS)[number];

/**
 * GitHub's 405 for a merge method the repo, or its branch's rules, doesn't take ("Squash merges are
 * not allowed on this repository."), as against one it can't merge now ("Pull Request is not
 * mergeable"): only the first is worth another method.
 */
const refusesMethod = (status: number, message: string) => status === 405 && /merge commit|squash merge|rebase merge|merge method|linear history/i.test(message);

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

/** GitHub's words for a refusal, when its body has them. */
export function githubMessage(status: number, text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: string };
    if (parsed.message) return `GitHub answered ${status}: ${parsed.message}`;
  } catch {
    // Not JSON: the status says enough.
  }
  return `GitHub answered ${status}.`;
}

/** A 2xx answer's JSON, else ProviderError with GitHub's words. */
function jsonOf<T>(answer: RestAnswer): T {
  if (answer.status < 200 || answer.status >= 300) throw new ProviderError(answer.status, githubMessage(answer.status, answer.text));
  return (answer.text ? JSON.parse(answer.text) : null) as T;
}

const limitUsedUp = (repo: string, until: number) => new ProviderError(429, `GitHub's rate limit for ${repo} is used up until ${clockUtc(until)}. Try again then.`);

/**
 * The REST calls and reads of a provider that reaches GitHub's REST API, through `send`. GET reads
 * are kept with their ETags (contracts/github.md, "Where reads come from") and each installation's
 * rate limit is read from GitHub's headers, whichever way they came.
 */
export abstract class GithubRest implements GithubReads {
  /** GET answers with their ETags. */
  readonly cache = new RestCache();
  readonly limits = new RateLimits();
  /** The merge method that last merged in each repo (`<installation> <repo>`): it goes first next time. */
  private readonly mergeMethods = new Map<string, MergeMethod>();

  /** One call to GitHub for the link's installation. Throws ProviderError when no answer came. */
  protected abstract send(link: GithubLink, request: RestRequest): Promise<RestAnswer>;

  /** One call as the App, any status, for GithubCalls (lib/github-calls.ts): the same `send`. */
  sendAsApp(link: GithubLink, request: RestRequest): Promise<RestAnswer> {
    return this.send(link, request);
  }

  async repositories(link: GithubLink, max: number): Promise<RepoInfo[]> {
    const found: GithubRepo[] = [];
    for (let page = 1; found.length < max; page += 1) {
      const answer = await this.rest<{ repositories: GithubRepo[] }>(link, { method: 'GET', path: `/installation/repositories?per_page=100&page=${page}`, permissions: { metadata: 'read' } });
      found.push(...answer.repositories);
      if (answer.repositories.length < 100) break;
    }
    return found
      .slice(0, max)
      .map(repoInfo)
      .sort((a, b) => a.repo.localeCompare(b.repo));
  }

  async repository(link: GithubLink, repo: string): Promise<RepoInfo> {
    return repoInfo(await this.rest<GithubRepo>(link, { method: 'GET', path: `/repos/${repo}`, permissions: { metadata: 'read' }, repo }));
  }

  /** `GET /repos/{repo}/languages`: bytes of code per language (contracts/github.md, "Repo info"). */
  async languages(link: GithubLink, repo: string): Promise<Record<string, number>> {
    return this.rest<Record<string, number>>(link, { method: 'GET', path: `/repos/${repo}/languages`, permissions: { metadata: 'read' }, repo });
  }

  async branchExists(link: GithubLink, repo: string, branch: string): Promise<boolean> {
    try {
      await this.rest(link, { method: 'GET', path: `/repos/${repo}/branches/${branch.split('/').map(encodeURIComponent).join('/')}`, permissions: { contents: 'read' }, repo });
      return true;
    } catch (error) {
      if (error instanceof ProviderError && error.status === 404 && !error.problem) return false;
      throw error;
    }
  }

  async openPullFrom(link: GithubLink, repo: string, branch: string): Promise<PullInfo | null> {
    const owner = repo.split('/')[0]!;
    const pulls = await this.rest<Parameters<typeof pullFromGithub>[0][]>(link, {
      method: 'GET',
      path: `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`,
      permissions: { pull_requests: 'read' },
      repo,
    });
    return pulls[0] ? pullFromGithub(pulls[0]) : null;
  }

  /** As the App: the pull request shows as the App's bot, whoever the run's person is. */
  async openPull(link: GithubLink, repo: string, input: { title: string; head: string; base: string; body: string; draft: boolean }, _actingFor?: ActingFor): Promise<PullInfo> {
    return pullFromGithub(await this.rest(link, { method: 'POST', path: `/repos/${repo}/pulls`, permissions: { pull_requests: 'write' }, repo, body: input }));
  }

  /**
   * The checks on a commit (contracts/github.md, "Reads", Check): its check runs, every page (at
   * most CHECK_PAGES), then its commit statuses (the combined status's latest per context) read as
   * checks. Statuses need `statuses: read`, which an installation may not have accepted yet: then,
   * or when they can't be read now, the check runs alone.
   */
  async checks(link: GithubLink, repo: string, ref: string): Promise<CheckInfo[]> {
    const runs: CheckInfo[] = [];
    for (let page = 1; page <= CHECK_PAGES; page += 1) {
      const answer = await this.get<{ total_count?: number; check_runs: Array<Parameters<typeof checkFromGithub>[0]> }>(
        link,
        repo,
        { checks: 'read' },
        `/repos/${repo}/commits/${encodeURIComponent(ref)}/check-runs?per_page=100${page > 1 ? `&page=${page}` : ''}`,
        FRESH_MS,
      );
      runs.push(...answer.check_runs.map(checkFromGithub));
      if (answer.check_runs.length < 100 || (typeof answer.total_count === 'number' && runs.length >= answer.total_count)) break;
    }
    return [...runs, ...(await this.statuses(link, repo, ref))];
  }

  /** A commit's statuses as checks; none when they can't be read (no `statuses: read` yet, or GitHub out of reach). */
  async statuses(link: GithubLink, repo: string, ref: string): Promise<CheckInfo[]> {
    const found: CheckInfo[] = [];
    try {
      for (let page = 1; page <= CHECK_PAGES; page += 1) {
        const answer = await this.get<{ total_count?: number; statuses?: Array<Parameters<typeof statusFromGithub>[0]> }>(
          link,
          repo,
          { statuses: 'read' },
          `/repos/${repo}/commits/${encodeURIComponent(ref)}/status?per_page=100${page > 1 ? `&page=${page}` : ''}`,
          FRESH_MS,
        );
        const statuses = answer.statuses ?? [];
        found.push(...statuses.filter((status) => typeof status.context === 'string' && status.context).map(statusFromGithub));
        if (statuses.length < 100 || (typeof answer.total_count === 'number' && found.length >= answer.total_count)) break;
      }
    } catch {
      return found;
    }
    return found;
  }

  /**
   * The end of a GitHub Actions job's log (contracts/github.md, "Logs of failing checks"): its last
   * LOG_TAIL_BYTES, or null when it can't be read (no `actions: read` yet, the log expired, GitHub
   * out of reach). Never cached: a log is read once, for a wake or a fix.
   */
  async jobLog(link: GithubLink, repo: string, jobId: string): Promise<JobLog | null> {
    if (!/^[1-9][0-9]{0,18}$/.test(jobId)) return null;
    let answer: RestAnswer;
    try {
      answer = await this.send(link, {
        method: 'GET',
        path: `/repos/${repo}/actions/jobs/${jobId}/logs`,
        permissions: { actions: 'read' },
        repo,
        accept: GITHUB_JSON,
        logTail: true,
        timeoutMs: 30_000,
      });
    } catch {
      return null;
    }
    this.limits.note(link.installationId, answer.status, answer.headers);
    if (answer.status < 200 || answer.status >= 300) return null;
    const bytes = answer.bytes ?? Buffer.from(answer.text);
    const tail = bytes.length > LOG_TAIL_BYTES ? bytes.subarray(bytes.length - LOG_TAIL_BYTES) : bytes;
    return { text: tail.toString('utf8'), truncated: bytes.length > LOG_TAIL_BYTES || answer.headers.get('otterflo-log-truncated') === 'true' };
  }

  async comment(link: GithubLink, repo: string, number: number, body: string, _actingFor: ActingFor): Promise<void> {
    await this.rest(link, { method: 'POST', path: `/repos/${repo}/issues/${number}/comments`, permissions: { pull_requests: 'write' }, repo, body: { body } });
  }

  // --- merging (contracts/agent-swarms.md, "Asking the person": ask_to_merge) --------------------

  /** One pull request with its `mergeable_state` and size, read fresh: a merge card decides on it. */
  async pull(link: GithubLink, repo: string, number: number, options: { spare?: boolean } = {}): Promise<PullState> {
    const held = options.spare ? this.limits.heldUntil(link.installationId, SPARE_CALLS_FLOOR) : null;
    if (held) throw limitUsedUp(repo, held);
    const answer = await this.send(link, { method: 'GET', path: `/repos/${repo}/pulls/${number}`, permissions: { pull_requests: 'read' }, repo, timeoutMs: 15_000 });
    this.limits.note(link.installationId, answer.status, answer.headers);
    if (options.spare && RateLimits.refused(answer.status, answer.headers)) throw limitUsedUp(repo, this.limits.heldUntil(link.installationId) ?? Date.now() + 60_000);
    const pull = jsonOf<
      Parameters<typeof pullFromGithub>[0] & {
        mergeable_state?: string | null;
        additions?: number;
        deletions?: number;
        changed_files?: number;
        updated_at?: string | null;
        user?: { login?: string } | null;
        head: { repo?: { full_name?: string } | null };
        base: { repo?: { full_name?: string } | null };
      }
    >(answer);
    return {
      ...pullFromGithub(pull),
      mergeableState: pull.mergeable_state ?? null,
      author: pull.user?.login ?? null,
      headRepo: pull.head.repo?.full_name ?? null,
      baseRepo: pull.base.repo?.full_name ?? null,
      additions: pull.additions ?? null,
      deletions: pull.deletions ?? null,
      changedFiles: pull.changed_files ?? null,
      updatedAt: pull.updated_at ?? null,
    };
  }

  /**
   * Merges as the App, only while the head is `sha` (GitHub answers 409 once it moved), with a token
   * that may only write contents, as GitHub asks for a merge. Such a token can't see which merge
   * methods a repo takes, so the one that last merged in the repo goes first, then merge, squash and
   * rebase: a merge is one PUT once a repo's method is known, and the next method is tried only when
   * GitHub answers that the repo doesn't take this one. GitHub's other refusals (405: not mergeable
   * now, 409: the head moved) come back as `merged: false` with its words.
   */
  async merge(link: GithubLink, repo: string, number: number, input: { sha: string; message: string }, _actingFor: ActingFor): Promise<MergeResult> {
    const key = `${link.installationId} ${repo.toLowerCase()}`;
    const known = this.mergeMethods.get(key);
    let last: MergeResult = { merged: false, sha: null, message: 'GitHub did not merge it.' };
    for (const method of known ? [known, ...MERGE_METHODS.filter((other) => other !== known)] : MERGE_METHODS) {
      const answer = await this.send(link, {
        method: 'PUT',
        path: `/repos/${repo}/pulls/${number}/merge`,
        permissions: { contents: 'write' },
        // A pull request that changes `.github/workflows` merges only with it.
        optional: WORKFLOWS_WRITE,
        repo,
        body: { sha: input.sha, merge_method: method, commit_message: input.message },
        timeoutMs: 30_000,
      });
      if (answer.status >= 200 && answer.status < 300) {
        if (this.mergeMethods.size >= 1000) this.mergeMethods.clear();
        this.mergeMethods.set(key, method);
        const merged = (answer.text ? JSON.parse(answer.text) : {}) as { merged?: boolean; sha?: string; message?: string };
        return { merged: merged.merged !== false, sha: merged.sha ?? null, message: merged.message ?? 'Pull Request successfully merged' };
      }
      last = { merged: false, sha: null, message: githubMessage(answer.status, answer.text) };
      if (!refusesMethod(answer.status, last.message)) {
        if (answer.status === 404 || answer.status >= 500 || answer.status === 401 || answer.status === 403) throw new ProviderError(answer.status, last.message);
        return last;
      }
      // The repo doesn't take this method (any more): the next one.
      if (this.mergeMethods.get(key) === method) this.mergeMethods.delete(key);
    }
    return last;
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

  async listPulls(link: GithubLink, repo: string, state: 'open' | 'closed' | 'all', max: number, options: { now?: boolean } = {}): Promise<PullDetails[]> {
    const answer = await this.get<Array<Parameters<typeof pullDetailsFromGithub>[0]>>(
      link,
      repo,
      { pull_requests: 'read' },
      `/repos/${repo}/pulls?state=${state}&sort=created&direction=desc&per_page=${Math.min(Math.max(max, 1), 100)}`,
      FRESH_MS,
      GITHUB_JSON,
      options.now,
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

  // --- the calls ------------------------------------------------------------------------------

  /** One call: a 2xx answer's JSON, else ProviderError with GitHub's words. */
  protected async rest<T>(link: GithubLink, request: RestRequest): Promise<T> {
    return jsonOf<T>(await this.send(link, { timeoutMs: 15_000, ...request }));
  }

  /**
   * A GET for a read, kept with its ETag (contracts/github.md, "Where reads come from"): a kept
   * answer is used for `keepMs`, then asked again with `If-None-Match` (GitHub's 304 doesn't count
   * against its rate limit). While the installation's rate limit is used up, or GitHub is out of
   * reach, a kept answer is used however old it is. With `now`, GitHub is asked whatever is kept, and
   * one it can't be asked about is an error.
   */
  protected async get<T>(link: GithubLink, repo: string, permissions: TokenPermissions, path: string, keepMs: number, accept = GITHUB_JSON, now = false): Promise<T> {
    const key = `${link.installationId} ${accept} ${path}`;
    const parse = (body: string): T => (accept === GITHUB_JSON ? (JSON.parse(body) as T) : (body as T));
    const fresh = now ? undefined : this.cache.fresh(key);
    if (fresh) return parse(fresh.body);
    const kept = this.cache.get(key);
    /** What stands in when GitHub can't be asked. */
    const old = now ? undefined : kept;
    const held = this.limits.heldUntil(link.installationId);
    if (held) {
      if (old) return parse(old.body);
      throw limitUsedUp(repo, held);
    }
    let res: RestAnswer;
    try {
      res = await this.send(link, { method: 'GET', path, permissions, repo, accept, ...(kept?.etag ? { ifNoneMatch: kept.etag } : {}), timeoutMs: 15_000 });
    } catch (error) {
      if (old && (!(error instanceof ProviderError) || error.transient)) return parse(old.body);
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(0, `GitHub can't be reached (${error instanceof Error ? error.message : String(error)}).`);
    }
    this.limits.note(link.installationId, res.status, res.headers);
    // Its place may have been taken while GitHub answered: what was kept still holds.
    if (res.status === 304 && kept) return parse((this.cache.renew(key, keepMs) ?? kept).body);
    if (res.status >= 200 && res.status < 300) return parse(this.cache.set(key, res.headers.get('etag'), res.text, keepMs).body);
    if (RateLimits.refused(res.status, res.headers)) {
      if (old) return parse(old.body);
      throw limitUsedUp(repo, this.limits.heldUntil(link.installationId) ?? Date.now() + 60_000);
    }
    if (res.status >= 500 && old) return parse(old.body);
    throw new ProviderError(res.status, githubMessage(res.status, res.text));
  }

  /** A file's first `maxBytes`, raw: what is past them is never read. */
  protected async rawStart(link: GithubLink, repo: string, path: string, maxBytes: number): Promise<Buffer> {
    const res = await this.send(link, { method: 'GET', path, permissions: { contents: 'read' }, repo, accept: 'application/vnd.github.raw+json', timeoutMs: 30_000, maxBytes });
    this.limits.note(link.installationId, res.status, res.headers);
    if (res.status < 200 || res.status >= 300) throw new ProviderError(res.status, `GitHub answered ${res.status}.`);
    return (res.bytes ?? Buffer.from(res.text)).subarray(0, maxBytes);
  }
}
