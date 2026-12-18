import { createHash } from 'node:crypto';
import type { CheckInfo } from './github-provider.js';
import type { GithubActor } from './github-actor.js';
import type { GithubRequest } from './github-calls.js';
import { type FakeSearchState, limitAnswer, listSearches, type ListLimit, repoPullRequestCounts, repoPullRequests } from './fake-github-search.js';

// The fake GitHub's route table for the pull request page (contracts/pull-request-review.md,
// "GitHub calls"): what `fake`'s GithubCalls answers, each write recorded with `by: "app"` or the
// person's login (contracts/github-accounts.md, "Calls as a person or the App"). It works on the
// fake provider's own repos, branches, pull requests and checks (`state`, the FakeGithubProvider),
// and keeps what the provider doesn't (threads, reviews, viewed marks, auto-merge, the repo's merge
// settings) beside it. GraphQL is `POST /graphql` with `{ operationName, query, variables }`.
// Framework-free; never in production (the provider isn't).

/** The App's bot, as the fake's pull requests and comments name it. */
export const FAKE_APP_LOGIN = 'otterflo-fake[bot]';

type Method = 'merge' | 'squash' | 'rebase';

/** What the route table reads of the fake provider (services/fake-github.provider.ts). */
export interface FakeGithubState {
  repos: Map<
    string,
    {
      id: string;
      repo: string;
      defaultBranch: string;
      installationId: string;
      branches: Map<string, { sha: string; files: Map<string, string | Buffer>; ahead: number; date: string; author: string; message: string }>;
      checks: Map<string, CheckInfo[]>;
    }
  >;
  pulls: Array<{
    number: number;
    url: string;
    title: string;
    state: 'open' | 'closed';
    draft: boolean;
    merged: boolean;
    mergedAt: string | null;
    headRef: string;
    headSha: string;
    baseRef: string;
    author: string | null;
    createdAt: string | null;
    updatedAt: string | null;
    repo: string;
    body: string;
    actingFor: string;
    headRepo?: string;
  }>;
  mergeableStates: Map<string, string>;
  mergeMethods: Map<string, Method[]>;
  merges: Array<{ repo: string; number: number; sha: string; message: string; method: Method; actingFor: string }>;
  jobLogs: Map<string, string>;
  pushBranch(repo: string, branch: string, options?: { files?: Record<string, string | Buffer>; ahead?: number; author?: string; message?: string }): { sha: string };
}

export interface FakeThreadComment {
  id: number;
  nodeId: string;
  body: string;
  author: string;
  by: string;
  createdAt: string;
  updatedAt: string;
  reviewId: number | null;
}

export interface FakeThread {
  id: string;
  repo: string;
  number: number;
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  startLine: number | null;
  startSide: 'LEFT' | 'RIGHT' | null;
  commitId: string;
  isResolved: boolean;
  isOutdated: boolean;
  resolvedBy: string | null;
  comments: FakeThreadComment[];
}

export interface FakeReview {
  id: number;
  nodeId: string;
  repo: string;
  number: number;
  state: 'COMMENTED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'DISMISSED';
  body: string;
  author: string;
  by: string;
  commitId: string;
  submittedAt: string;
}

export interface FakeIssueComment {
  id: number;
  nodeId: string;
  repo: string;
  number: number;
  body: string;
  author: string;
  by: string;
  createdAt: string;
}

export interface FakeWrite {
  method: string;
  path: string;
  operation: string | null;
  by: string;
  body: unknown;
}

/** What the fake keeps of pull requests beside the provider. */
export interface FakePullsState {
  threads: FakeThread[];
  reviews: FakeReview[];
  issueComments: FakeIssueComment[];
  /** `<repo>#<number>` → requested logins. */
  requested: Map<string, Set<string>>;
  autoMerge: Map<string, { method: Method; by: string; at: string }>;
  /** `<repo>#<number>#<login>` → viewed paths. */
  viewed: Map<string, Set<string>>;
  /** Repos (`owner/name`) that allow auto-merge. */
  autoMergeAllowed: Set<string>;
  /** `<repo>` → required check names. */
  required: Map<string, Set<string>>;
  /** `<repo>` → who may be asked to review. */
  collaborators: Map<string, Array<{ login: string; name: string | null }>>;
  /** Pull requests (`<repo>#<number>`) whose base wants an approval first. */
  reviewRequired: Set<string>;
  /** `<repo>#<number>` → commits the base has that the head doesn't. */
  behind: Map<string, number>;
  /** `<repo>#<number>` → events the timeline shows besides commits, comments and reviews. */
  events: Map<string, Array<{ kind: string; at: string; by: string | null; detail?: Record<string, unknown> }>>;
  /** Every write, with who it went as: `app` or the person's login. */
  writes: FakeWrite[];
  /** The next call to this path (`/graphql:<operation>` for GraphQL) answers this, once. */
  failNext: Map<string, { status: number; message: string }>;
  /**
   * Permissions the installation hasn't accepted yet (`checks`, `statuses`, `pull_requests`…), for
   * the repo page's list (`setListModes`): Checks or Commit statuses missing, its token is minted
   * without them and each rollup is `FORBIDDEN`; another missing, the token isn't minted at all.
   */
  notAccepted: Set<string>;
  /** GitHub's limit on the repo page's list, as tests set it (`setListModes`). */
  listLimit: ListLimit | null;
  /** Row fields GitHub refuses the list's token (`latestOpinionatedReviews`, `author.name`…), as tests set them (`setListModes`). */
  refusedFields: Set<string>;
  nextId: number;
}

const kept = new WeakMap<object, FakePullsState>();

/** The fake's pull request state beside a provider, made on first use. */
export function fakePulls(state: object): FakePullsState {
  let found = kept.get(state);
  if (!found) {
    found = {
      threads: [],
      reviews: [],
      issueComments: [],
      requested: new Map(),
      autoMerge: new Map(),
      viewed: new Map(),
      autoMergeAllowed: new Set(),
      required: new Map(),
      collaborators: new Map(),
      reviewRequired: new Set(),
      behind: new Map(),
      events: new Map(),
      writes: [],
      failNext: new Map(),
      notAccepted: new Set(),
      listLimit: null,
      refusedFields: new Set(),
      nextId: 9000,
    };
    kept.set(state, found);
  }
  return found;
}

/** What a test seeds: the provider it works beside, and a repo's settings, threads and reviews. */
export interface PullsSeed {
  fake: FakeGithubState;
  repo: string;
  autoMergeAllowed?: boolean;
  required?: string[];
  collaborators?: Array<{ login: string; name?: string | null }>;
  pulls?: Array<{
    number: number;
    reviewRequired?: boolean;
    behind?: number;
    requested?: string[];
    reviews?: Array<{ author: string; state: FakeReview['state']; body?: string }>;
    threads?: Array<{ path: string; line: number; side?: 'LEFT' | 'RIGHT'; resolved?: boolean; outdated?: boolean; comments: Array<{ author: string; body: string }> }>;
    comments?: Array<{ author: string; body: string }>;
  }>;
}

/**
 * The repo page's list's modes for a test: permissions the installation hasn't accepted, row fields
 * GitHub refuses the token anyway, and GitHub's limit (`search`: calls that search; `graphql`:
 * every call). Each left out stays as it was.
 */
export function setListModes(fake: unknown, modes: { notAccepted?: readonly string[]; refusedFields?: readonly string[]; limit?: ListLimit | null }): void {
  const pulls = fakePulls(fake as object);
  if (modes.notAccepted) pulls.notAccepted = new Set(modes.notAccepted);
  if (modes.refusedFields) pulls.refusedFields = new Set(modes.refusedFields);
  if (modes.limit !== undefined) pulls.listLimit = modes.limit;
}

/** The permissions the list's calls can't do without: missing, no token is minted (the cloud's `403 missing_capability`). */
export const LIST_REQUIRED = ['pull_requests', 'metadata'] as const;

/** Seeds the fake's pull requests, reviews, threads and checks for a test. */
export function seedPulls(seed: unknown): void {
  const { fake, repo, ...rest } = seed as PullsSeed;
  const pulls = fakePulls(fake);
  const name = repoOf(fake, repo)?.repo ?? repo;
  if (rest.autoMergeAllowed !== undefined) {
    if (rest.autoMergeAllowed) pulls.autoMergeAllowed.add(name);
    else pulls.autoMergeAllowed.delete(name);
  }
  if (rest.required) pulls.required.set(name, new Set(rest.required));
  if (rest.collaborators) pulls.collaborators.set(name, rest.collaborators.map((one) => ({ login: one.login, name: one.name ?? null })));
  for (const pull of rest.pulls ?? []) {
    const key = `${name}#${pull.number}`;
    const found = fake.pulls.find((one) => one.repo === name && one.number === pull.number);
    const head = found ? headOf(fake, found) : '';
    if (pull.reviewRequired !== undefined) {
      if (pull.reviewRequired) pulls.reviewRequired.add(key);
      else pulls.reviewRequired.delete(key);
    }
    if (pull.behind !== undefined) pulls.behind.set(key, pull.behind);
    if (pull.requested) pulls.requested.set(key, new Set(pull.requested));
    for (const review of pull.reviews ?? []) {
      const id = next(pulls);
      pulls.reviews.push({ id, nodeId: `PRR_${id}`, repo: name, number: pull.number, state: review.state, body: review.body ?? '', author: review.author, by: review.author, commitId: head, submittedAt: now() });
    }
    for (const thread of pull.threads ?? []) {
      const id = next(pulls);
      pulls.threads.push({
        id: `PRRT_${id}`,
        repo: name,
        number: pull.number,
        path: thread.path,
        line: thread.line,
        side: thread.side ?? 'RIGHT',
        startLine: null,
        startSide: null,
        commitId: head,
        isResolved: !!thread.resolved,
        isOutdated: !!thread.outdated,
        resolvedBy: thread.resolved ? thread.comments[0]?.author ?? null : null,
        comments: thread.comments.map((comment) => {
          const commentId = next(pulls);
          return { id: commentId, nodeId: `PRRC_${commentId}`, body: comment.body, author: comment.author, by: comment.author, createdAt: now(), updatedAt: now(), reviewId: null };
        }),
      });
    }
    for (const comment of pull.comments ?? []) {
      const id = next(pulls);
      pulls.issueComments.push({ id, nodeId: `IC_${id}`, repo: name, number: pull.number, body: comment.body, author: comment.author, by: comment.author, createdAt: now() });
    }
  }
}

type Answer = { status: number; body: unknown; headers?: Record<string, string> };

/** The fake's answer to one call, or null when no route of the table handles it. */
export function handle(state: unknown, actor: GithubActor, request: GithubRequest): Answer | null {
  const fake = state as FakeGithubState;
  const pulls = fakePulls(fake);
  const by = actor.kind === 'person' ? actor.login : 'app';
  const login = actor.kind === 'person' ? actor.login : FAKE_APP_LOGIN;
  if (request.method === 'POST' && request.path === '/graphql') {
    const body = (request.body ?? {}) as { operationName?: string; query?: string; variables?: Record<string, unknown> };
    // Named by `operationName`, or by the operation the query text declares.
    const operation = body.operationName ?? /^\s*(?:query|mutation)\s+(\w+)/.exec(body.query ?? '')?.[1] ?? '';
    const failing = takeFailure(pulls, `/graphql:${operation}`);
    if (failing) return graphqlError(failing.message, failing.status === 404 ? 'NOT_FOUND' : failing.status === 403 ? 'FORBIDDEN' : 'UNPROCESSABLE');
    const answer = graphql(fake, pulls, operation, body.variables ?? {}, { by, login, person: actor.kind === 'person' });
    if (answer && isWrite(operation)) pulls.writes.push({ method: 'POST', path: '/graphql', operation, by, body: body.variables ?? {} });
    return answer;
  }
  const match = /^\/repos\/([^/]+)\/([^/]+)\/(pulls|issues|commits|compare)(?:\/([^/]+))?((?:\/[^/]+)*)$/.exec(request.path);
  if (!match) return null;
  const failing = takeFailure(pulls, request.path);
  if (failing) return { status: failing.status, body: { message: failing.message } };
  const repo = repoOf(fake, `${decodeURIComponent(match[1]!)}/${decodeURIComponent(match[2]!)}`);
  if (!repo) return notFound();
  const [kind, id, rest] = [match[3]!, match[4] ?? null, match[5] ?? ''];
  const answer = rest_(fake, pulls, repo.repo, kind, id, rest, request, { by, login });
  if (answer && request.method !== 'GET' && answer.status < 400) pulls.writes.push({ method: request.method, path: request.path, operation: null, by, body: request.body ?? null });
  return answer;
}

// --- REST ------------------------------------------------------------------------------------------

function rest_(fake: FakeGithubState, pulls: FakePullsState, repo: string, kind: string, id: string | null, rest: string, request: GithubRequest, who: { by: string; login: string }): Answer | null {
  if (kind === 'commits' && id && request.method === 'GET' && !rest) return commitAnswer(fake, repo, id);
  if (kind === 'compare' && id && request.method === 'GET' && !rest) return compareAnswer(fake, pulls, repo, decodeURIComponent(id));
  // A pull request's number as GitHub writes it: `03` isn't one.
  if (!id || !/^[1-9][0-9]{0,9}$/.test(id)) return null;
  const number = Number(id);
  const pull = fake.pulls.find((one) => one.repo === repo && one.number === number);
  // An issue that isn't a pull request is the provider's own route's (a comment on an issue).
  if (!pull) return kind === 'issues' ? null : notFound();
  const key = `${repo}#${number}`;
  const body = (request.body ?? {}) as Record<string, unknown>;

  if (kind === 'issues') {
    if (rest === '/comments' && request.method === 'POST') {
      const commentId = next(pulls);
      const comment: FakeIssueComment = { id: commentId, nodeId: `IC_${commentId}`, repo, number, body: String(body.body ?? ''), author: who.login, by: who.by, createdAt: now() };
      pulls.issueComments.push(comment);
      return { status: 201, body: { id: commentId, node_id: comment.nodeId, body: comment.body, user: { login: who.login }, created_at: comment.createdAt, updated_at: comment.createdAt, html_url: `${pull.url}#issuecomment-${commentId}` } };
    }
    return null;
  }

  switch (`${request.method} ${rest}`) {
    case 'GET ':
      return { status: 200, body: pullJson(fake, pulls, pull) };
    case 'PATCH ': {
      if (typeof body.title === 'string') pull.title = body.title;
      if (typeof body.body === 'string') pull.body = body.body;
      if (body.state === 'closed' && pull.state === 'open' && !pull.merged) {
        pull.state = 'closed';
        event(pulls, key, 'closed', who.login);
      } else if (body.state === 'open' && pull.state === 'closed' && !pull.merged) {
        pull.state = 'open';
        event(pulls, key, 'reopened', who.login);
      }
      pull.updatedAt = now();
      return { status: 200, body: pullJson(fake, pulls, pull) };
    }
    case 'GET /files': {
      const files = pullFiles(fake, pull);
      const perPage = Number(request.query?.per_page ?? 30);
      const page = Number(request.query?.page ?? 1);
      return { status: 200, body: files.slice((page - 1) * perPage, page * perPage) };
    }
    case 'GET /commits':
      return { status: 200, body: pullCommits(fake, pull) };
    case 'POST /comments': {
      const line = Number(body.line);
      const side = body.side === 'LEFT' ? 'LEFT' : 'RIGHT';
      if (!lineInDiff(fake, pull, String(body.path ?? ''), line, side)) return unprocessable('Validation Failed: pull_request_review_thread.line must be part of the diff');
      const thread = newThread(pulls, repo, number, { path: String(body.path), line, side, startLine: num(body.start_line), startSide: body.start_side === 'LEFT' ? 'LEFT' : body.start_line ? 'RIGHT' : null, commitId: String(body.commit_id ?? headOf(fake, pull)) });
      const comment = addComment(pulls, thread, String(body.body ?? ''), who, null);
      return { status: 201, body: commentJson(pull, thread, comment) };
    }
    case 'POST /reviews': {
      const event = String(body.event ?? 'COMMENT');
      const state = event === 'APPROVE' ? 'APPROVED' : event === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'COMMENTED';
      if (state !== 'COMMENTED' && pull.author && pull.author.toLowerCase() === who.login.toLowerCase()) {
        return unprocessable(`Unprocessable Entity: Can not ${state === 'APPROVED' ? 'approve' : 'request changes on'} your own pull request`);
      }
      const comments = Array.isArray(body.comments) ? (body.comments as Array<Record<string, unknown>>) : [];
      for (const comment of comments) {
        if (!lineInDiff(fake, pull, String(comment.path ?? ''), Number(comment.line), comment.side === 'LEFT' ? 'LEFT' : 'RIGHT')) {
          return unprocessable('Unprocessable Entity: Line could not be resolved');
        }
      }
      const reviewId = next(pulls);
      const review: FakeReview = { id: reviewId, nodeId: `PRR_${reviewId}`, repo, number, state, body: String(body.body ?? ''), author: who.login, by: who.by, commitId: String(body.commit_id ?? headOf(fake, pull)), submittedAt: now() };
      pulls.reviews.push(review);
      for (const comment of comments) {
        const thread = newThread(pulls, repo, number, {
          path: String(comment.path),
          line: Number(comment.line),
          side: comment.side === 'LEFT' ? 'LEFT' : 'RIGHT',
          startLine: num(comment.start_line),
          startSide: comment.start_side === 'LEFT' ? 'LEFT' : comment.start_line ? 'RIGHT' : null,
          commitId: review.commitId,
        });
        addComment(pulls, thread, String(comment.body ?? ''), who, reviewId);
      }
      pulls.requested.get(key)?.delete(who.login);
      return { status: 200, body: { id: reviewId, node_id: review.nodeId, state, body: review.body, html_url: `${pull.url}#pullrequestreview-${reviewId}`, user: { login: who.login }, submitted_at: review.submittedAt } };
    }
    case 'POST /requested_reviewers': {
      const logins = Array.isArray(body.reviewers) ? (body.reviewers as string[]) : [];
      if (pull.author && logins.some((one) => one.toLowerCase() === pull.author!.toLowerCase())) {
        return unprocessable('Review cannot be requested from pull request author.');
      }
      const set = pulls.requested.get(key) ?? new Set<string>();
      for (const one of logins) {
        set.add(one);
        event(pulls, key, 'review_requested', who.login, { reviewer: one });
      }
      pulls.requested.set(key, set);
      return { status: 201, body: pullJson(fake, pulls, pull) };
    }
    case 'DELETE /requested_reviewers': {
      const logins = Array.isArray(body.reviewers) ? (body.reviewers as string[]) : [];
      for (const one of logins) pulls.requested.get(key)?.delete(one);
      return { status: 200, body: pullJson(fake, pulls, pull) };
    }
    case 'PUT /merge': {
      const method = (body.merge_method as Method | undefined) ?? 'merge';
      if (!(fake.mergeMethods.get(repo) ?? ['merge', 'squash', 'rebase']).includes(method)) {
        return { status: 405, body: { message: `${method === 'squash' ? 'Squash merges' : method === 'rebase' ? 'Rebase merges' : 'Merge commits'} are not allowed on this repository.` } };
      }
      if (pull.merged || pull.state !== 'open') return { status: 405, body: { message: 'Pull Request is not mergeable' } };
      if (body.sha && body.sha !== headOf(fake, pull)) return { status: 409, body: { message: 'Head branch was modified. Review and try the merge again.' } };
      if (['BLOCKED', 'DIRTY', 'DRAFT', 'BEHIND', 'UNKNOWN'].includes(mergeStateOf(fake, pulls, pull))) return { status: 405, body: { message: 'Pull Request is not mergeable' } };
      merge(fake, pulls, pull, method, who, String(body.commit_message ?? body.commit_title ?? ''));
      return { status: 200, body: { sha: hash(repo, 'merge', String(number)), merged: true, message: 'Pull Request successfully merged' } };
    }
    default: {
      const reply = /^\/comments\/(\d+)\/replies$/.exec(rest);
      if (reply && request.method === 'POST') {
        const thread = pulls.threads.find((one) => one.repo === repo && one.number === number && one.comments.some((comment) => comment.id === Number(reply[1])));
        if (!thread) return notFound();
        const comment = addComment(pulls, thread, String(body.body ?? ''), who, null);
        return { status: 201, body: commentJson(pull, thread, comment) };
      }
      return null;
    }
  }
}

function commitAnswer(fake: FakeGithubState, repo: string, sha: string): Answer {
  const found = repoOf(fake, repo)!;
  for (const pull of fake.pulls.filter((one) => one.repo === found.repo)) {
    const commits = pullCommits(fake, pull);
    const commit = commits.find((one) => one.sha === sha);
    if (commit) {
      const files = commit.sha === headOf(fake, pull) ? pullFiles(fake, pull) : [];
      return { status: 200, body: { ...commit, files } };
    }
  }
  for (const branch of found.branches.values()) {
    if (branch.sha === sha) return { status: 200, body: { sha, commit: { message: branch.message, author: { name: branch.author, date: branch.date } }, author: null, parents: [], files: [] } };
  }
  return notFound();
}

/**
 * `base...head`. For an open pull request's `head...base`: the base's commits its head doesn't have
 * (`behind`). Else two branches (or their heads): what `head` changed from `base`, as GitHub's
 * compare lists it.
 */
function compareAnswer(fake: FakeGithubState, pulls: FakePullsState, repo: string, basehead: string): Answer {
  const [from = '', to = ''] = basehead.split('...');
  const pull = fake.pulls.find((one) => one.repo === repo && one.state === 'open' && (headOf(fake, one) === from || one.headRef === from) && one.baseRef === to);
  if (pull) {
    const ahead = pulls.behind.get(`${repo}#${pull.number}`) ?? 0;
    const commits = Array.from({ length: ahead }, (_, index) => ({ sha: hash(repo, to, String(index)), commit: { message: `Change on ${to} (${index + 1})`, author: { name: 'Sam Taylor', date: now() } } }));
    return { status: 200, body: { ahead_by: ahead, behind_by: 0, total_commits: ahead, commits, files: [] } };
  }
  const found = repoOf(fake, repo)!;
  const at = (ref: string) => found.branches.get(ref) ?? [...found.branches.values()].find((branch) => branch.sha === ref) ?? null;
  const base = at(from);
  const head = at(to);
  if (!base || !head) return notFound();
  const headRef = [...found.branches].find(([, branch]) => branch === head)?.[0] ?? to;
  const files = pullFiles(fake, { repo: found.repo, baseRef: [...found.branches].find(([, branch]) => branch === base)?.[0] ?? from, headRef, headSha: head.sha, state: 'closed', merged: false } as FakeGithubState['pulls'][number]);
  const count = base === head ? 0 : Math.max(1, head.ahead);
  const commits = Array.from({ length: count }, (_, index) => ({ sha: index === count - 1 ? head.sha : hash(head.sha, String(index)), commit: { message: index === count - 1 ? head.message : `Work on ${headRef} (${index + 1})`, author: { name: head.author, date: head.date } } }));
  return { status: 200, body: { ahead_by: count, behind_by: 0, total_commits: count, commits, files } };
}

// --- GraphQL ---------------------------------------------------------------------------------------

const WRITES = new Set(['MarkFileAsViewed', 'UnmarkFileAsViewed', 'ResolveReviewThread', 'UnresolveReviewThread', 'EnablePullRequestAutoMerge', 'DisablePullRequestAutoMerge', 'UpdatePullRequestBranch']);
const isWrite = (operation: string) => WRITES.has(operation);

function graphql(fake: FakeGithubState, pulls: FakePullsState, operation: string, variables: Record<string, unknown>, who: { by: string; login: string; person: boolean }): Answer {
  const byName = () => {
    const repo = repoOf(fake, `${String(variables.owner)}/${String(variables.name)}`);
    if (!repo) return null;
    const pull = variables.number === undefined ? null : (fake.pulls.find((one) => one.repo === repo.repo && one.number === Number(variables.number)) ?? null);
    return { repo, pull };
  };
  switch (operation) {
    case 'PullRequestPage': {
      const found = byName();
      if (!found) return graphqlError('Could not resolve to a Repository.', 'NOT_FOUND');
      const methods = fake.mergeMethods.get(found.repo.repo) ?? ['merge', 'squash', 'rebase'];
      return data({
        repository: {
          nameWithOwner: found.repo.repo,
          mergeCommitAllowed: methods.includes('merge'),
          squashMergeAllowed: methods.includes('squash'),
          rebaseMergeAllowed: methods.includes('rebase'),
          autoMergeAllowed: pulls.autoMergeAllowed.has(found.repo.repo),
          pullRequest: found.pull ? pullNode(fake, pulls, found.pull) : null,
        },
      });
    }
    case 'PullRequestThreads': {
      const found = byName();
      if (!found?.pull) return graphqlError('Could not resolve to a PullRequest.', 'NOT_FOUND');
      const threads = pulls.threads.filter((one) => one.repo === found.repo.repo && one.number === found.pull!.number);
      return data({
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: threads.map((thread) => ({
                id: thread.id,
                path: thread.path,
                line: thread.isOutdated ? null : thread.line,
                startLine: thread.isOutdated ? null : thread.startLine,
                originalLine: thread.line,
                originalStartLine: thread.startLine,
                diffSide: thread.side,
                startDiffSide: thread.startSide,
                isResolved: thread.isResolved,
                isOutdated: thread.isOutdated,
                viewerCanReply: true,
                viewerCanResolve: !thread.isResolved,
                viewerCanUnresolve: thread.isResolved,
                resolvedBy: thread.resolvedBy ? person(thread.resolvedBy) : null,
                comments: {
                  nodes: thread.comments.map((comment) => ({
                    id: comment.nodeId,
                    databaseId: comment.id,
                    body: comment.body,
                    createdAt: comment.createdAt,
                    updatedAt: comment.updatedAt,
                    url: `${found.pull!.url}#discussion_r${comment.id}`,
                    author: person(comment.author),
                    pullRequestReview: comment.reviewId ? { databaseId: comment.reviewId, state: pulls.reviews.find((review) => review.id === comment.reviewId)?.state ?? 'COMMENTED' } : null,
                  })),
                },
              })),
            },
          },
        },
      });
    }
    case 'PullRequestTimeline': {
      const found = byName();
      if (!found?.pull) return graphqlError('Could not resolve to a PullRequest.', 'NOT_FOUND');
      return data({ repository: { pullRequest: { createdAt: found.pull.createdAt, author: person(found.pull.author ?? 'ghost'), timelineItems: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: timeline(fake, pulls, found.pull) } } } });
    }
    case 'PullRequestChecks': {
      const found = byName();
      if (!found?.pull) return graphqlError('Could not resolve to a PullRequest.', 'NOT_FOUND');
      const head = headOf(fake, found.pull);
      const required = pulls.required.get(found.repo.repo) ?? new Set<string>();
      const contexts = checksAt(fake, found.pull).map((check) => checkNode(check, required.has(check.name)));
      return data({ repository: { pullRequest: { headRefOid: head, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: contexts.length ? { contexts: { nodes: contexts } } : null } }] } } } });
    }
    case 'AssignableUsers': {
      const found = byName();
      if (!found) return graphqlError('Could not resolve to a Repository.', 'NOT_FOUND');
      const query = String(variables.query ?? '').toLowerCase();
      const people = (pulls.collaborators.get(found.repo.repo) ?? DEFAULT_COLLABORATORS).filter(
        (one) => !query || one.login.toLowerCase().includes(query) || (one.name ?? '').toLowerCase().includes(query),
      );
      return data({ repository: { assignableUsers: { nodes: people.slice(0, 20).map((one) => ({ login: one.login, name: one.name, avatarUrl: null, databaseId: idOf(one.login) })) } } });
    }
    case 'ViewerFiles': {
      if (!who.person) return graphqlError('Resource not accessible by integration', 'FORBIDDEN');
      const found = byName();
      if (!found?.pull) return graphqlError('Could not resolve to a PullRequest.', 'NOT_FOUND');
      const viewed = pulls.viewed.get(`${found.repo.repo}#${found.pull.number}#${who.login}`) ?? new Set<string>();
      return data({
        repository: {
          pullRequest: { files: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: pullFiles(fake, found.pull).map((file) => ({ path: file.filename, viewerViewedState: viewed.has(file.filename) ? 'VIEWED' : 'UNVIEWED' })) } },
        },
      });
    }
    case 'MarkFileAsViewed':
    case 'UnmarkFileAsViewed': {
      if (!who.person) return graphqlError('Resource not accessible by integration', 'FORBIDDEN');
      const pull = pullByNode(fake, String(variables.pullRequestId));
      if (!pull) return graphqlError('Could not resolve to a node with the global id.', 'NOT_FOUND');
      const key = `${pull.repo}#${pull.number}#${who.login}`;
      const set = pulls.viewed.get(key) ?? new Set<string>();
      if (operation === 'MarkFileAsViewed') set.add(String(variables.path));
      else set.delete(String(variables.path));
      pulls.viewed.set(key, set);
      return data({ [operation === 'MarkFileAsViewed' ? 'markFileAsViewed' : 'unmarkFileAsViewed']: { clientMutationId: null } });
    }
    case 'ResolveReviewThread':
    case 'UnresolveReviewThread': {
      const thread = pulls.threads.find((one) => one.id === variables.threadId);
      if (!thread) return graphqlError('Could not resolve to a node with the global id.', 'NOT_FOUND');
      const resolve = operation === 'ResolveReviewThread';
      thread.isResolved = resolve;
      thread.resolvedBy = resolve ? who.login : null;
      return data({ [resolve ? 'resolveReviewThread' : 'unresolveReviewThread']: { thread: { id: thread.id, isResolved: resolve, ...(resolve ? { resolvedBy: person(who.login) } : {}) } } });
    }
    case 'EnablePullRequestAutoMerge': {
      const pull = pullByNode(fake, String(variables.pullRequestId));
      if (!pull) return graphqlError('Could not resolve to a node with the global id.', 'NOT_FOUND');
      if (!pulls.autoMergeAllowed.has(pull.repo)) return graphqlError('Pull request Auto merge is not allowed for this repository', 'UNPROCESSABLE');
      if (variables.expectedHeadOid !== headOf(fake, pull)) return graphqlError('Pull request head has changed: expected head oid does not match', 'UNPROCESSABLE');
      const status = mergeStateOf(fake, pulls, pull);
      if (status === 'CLEAN' || status === 'HAS_HOOKS' || status === 'UNSTABLE') return graphqlError('Pull request Pull request is in clean status', 'UNPROCESSABLE');
      const method = String(variables.mergeMethod ?? 'MERGE').toLowerCase() as Method;
      const at = now();
      pulls.autoMerge.set(`${pull.repo}#${pull.number}`, { method, by: who.login, at });
      event(pulls, `${pull.repo}#${pull.number}`, 'auto_merge_enabled', who.login);
      return data({ enablePullRequestAutoMerge: { pullRequest: { id: pullNodeId(pull), autoMergeRequest: { mergeMethod: method.toUpperCase(), enabledAt: at, enabledBy: person(who.login) } } } });
    }
    case 'DisablePullRequestAutoMerge': {
      const pull = pullByNode(fake, String(variables.pullRequestId));
      if (!pull) return graphqlError('Could not resolve to a node with the global id.', 'NOT_FOUND');
      pulls.autoMerge.delete(`${pull.repo}#${pull.number}`);
      return data({ disablePullRequestAutoMerge: { pullRequest: { id: pullNodeId(pull), autoMergeRequest: null } } });
    }
    case 'UpdatePullRequestBranch': {
      const pull = pullByNode(fake, String(variables.pullRequestId));
      if (!pull) return graphqlError('Could not resolve to a node with the global id.', 'NOT_FOUND');
      if (variables.expectedHeadOid !== headOf(fake, pull)) return graphqlError('Expected head oid does not match the head of the pull request', 'UNPROCESSABLE');
      const key = `${pull.repo}#${pull.number}`;
      if (!(pulls.behind.get(key) ?? 0)) return graphqlError('There are no new commits on the base branch.', 'UNPROCESSABLE');
      const method = String(variables.updateMethod ?? 'MERGE');
      const moved = fake.pushBranch(pull.repo, pull.headRef, { message: method === 'REBASE' ? `Rebase ${pull.headRef} onto ${pull.baseRef}` : `Merge branch '${pull.baseRef}' into ${pull.headRef}` });
      pull.headSha = moved.sha;
      pulls.behind.set(key, 0);
      return data({ updatePullRequestBranch: { pullRequest: { id: pullNodeId(pull), headRefOid: moved.sha } } });
    }
    // The repo page's list and its counts (contracts/github.md, "The repo page"): lib/fake-github-search.ts.
    case 'RepoPullRequests':
    case 'RepoPullRequestCounts': {
      // The direct provider's token: asked with Pull requests and Metadata, Checks and Commit statuses while accepted.
      if (LIST_REQUIRED.some((name) => pulls.notAccepted.has(name))) return { status: 422, body: { message: 'The permissions requested are not granted to this installation.' } };
      const limited = limitAnswer(pulls.listLimit, listSearches(operation, variables));
      if (limited) return limited;
      // Checks or Commit statuses not accepted: the token comes without them, and each rollup is refused.
      const refused = new Set([...pulls.refusedFields, ...(pulls.notAccepted.has('checks') || pulls.notAccepted.has('statuses') ? ['statusCheckRollup'] : [])]);
      const searchable = { ...searchState(fake, pulls), refused };
      return operation === 'RepoPullRequests' ? repoPullRequests(searchable, variables) : repoPullRequestCounts(searchable, variables);
    }
    default:
      return graphqlError(`Unknown operation ${operation}`, 'UNPROCESSABLE');
  }
}

const DEFAULT_COLLABORATORS = [
  { login: 'sam-taylor', name: 'Sam Taylor' },
  { login: 'dana-brooks', name: 'Dana Brooks' },
  { login: 'alex-morgan', name: 'Alex Morgan' },
];

function pullNode(fake: FakeGithubState, pulls: FakePullsState, pull: FakeGithubState['pulls'][number]) {
  const key = `${pull.repo}#${pull.number}`;
  const files = pullFiles(fake, pull);
  const auto = pulls.autoMerge.get(key);
  const latest = latestReviews(pulls, pull);
  const mergedEvent = (pulls.events.get(key) ?? []).find((one) => one.kind === 'merged');
  return {
    id: pullNodeId(pull),
    number: pull.number,
    url: pull.url,
    title: pull.title,
    body: pull.body,
    state: pull.merged ? 'MERGED' : pull.state === 'open' ? 'OPEN' : 'CLOSED',
    isDraft: pull.draft,
    locked: false,
    createdAt: pull.createdAt,
    updatedAt: pull.updatedAt,
    mergedAt: pull.mergedAt,
    mergedBy: pull.merged ? person(mergedEvent?.by ?? FAKE_APP_LOGIN) : null,
    author: person(pull.author ?? 'ghost'),
    headRefName: pull.headRef,
    baseRefName: pull.baseRef,
    headRefOid: headOf(fake, pull),
    baseRefOid: repoOf(fake, pull.repo)!.branches.get(pull.baseRef)?.sha ?? '',
    isCrossRepository: !!pull.headRepo && pull.headRepo.toLowerCase() !== pull.repo.toLowerCase(),
    mergeStateStatus: pull.state === 'open' && !pull.merged ? mergeStateOf(fake, pulls, pull) : 'UNKNOWN',
    mergeable: mergeStateOf(fake, pulls, pull) === 'DIRTY' ? 'CONFLICTING' : 'MERGEABLE',
    reviewDecision: reviewDecisionOf(pulls, pull),
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    changedFiles: files.length,
    commits: { totalCount: pullCommits(fake, pull).length },
    autoMergeRequest: auto ? { mergeMethod: auto.method.toUpperCase(), enabledAt: auto.at, enabledBy: person(auto.by) } : null,
    reviewRequests: { nodes: [...(pulls.requested.get(key) ?? [])].map((login) => ({ requestedReviewer: { __typename: 'User', login, name: nameOf(pulls, pull.repo, login), avatarUrl: null, databaseId: idOf(login) } })) },
    latestReviews: { nodes: latest.map((review) => ({ id: review.nodeId, state: review.state, submittedAt: review.submittedAt, author: person(review.author) })) },
  };
}

function timeline(fake: FakeGithubState, pulls: FakePullsState, pull: FakeGithubState['pulls'][number]) {
  const key = `${pull.repo}#${pull.number}`;
  const items: Array<{ at: string; node: Record<string, unknown> }> = [];
  for (const commit of pullCommits(fake, pull)) {
    items.push({ at: commit.commit.author.date, node: { __typename: 'PullRequestCommit', commit: { oid: commit.sha, messageHeadline: commit.commit.message.split('\n')[0], committedDate: commit.commit.author.date, author: { name: commit.commit.author.name, user: null } } } });
  }
  for (const comment of pulls.issueComments.filter((one) => one.repo === pull.repo && one.number === pull.number)) {
    items.push({ at: comment.createdAt, node: { __typename: 'IssueComment', databaseId: comment.id, createdAt: comment.createdAt, body: comment.body, author: person(comment.author) } });
  }
  for (const review of pulls.reviews.filter((one) => one.repo === pull.repo && one.number === pull.number)) {
    items.push({ at: review.submittedAt, node: { __typename: 'PullRequestReview', databaseId: review.id, state: review.state, submittedAt: review.submittedAt, createdAt: review.submittedAt, body: review.body, author: person(review.author) } });
  }
  const typenames: Record<string, string> = {
    closed: 'ClosedEvent',
    reopened: 'ReopenedEvent',
    merged: 'MergedEvent',
    auto_merge_enabled: 'AutoMergeEnabledEvent',
    review_requested: 'ReviewRequestedEvent',
    ready_for_review: 'ReadyForReviewEvent',
    converted_to_draft: 'ConvertToDraftEvent',
    force_pushed: 'HeadRefForcePushedEvent',
  };
  for (const one of pulls.events.get(key) ?? []) {
    const typename = typenames[one.kind];
    if (!typename) continue;
    items.push({
      at: one.at,
      node: {
        __typename: typename,
        createdAt: one.at,
        actor: one.by ? person(one.by) : null,
        ...(one.kind === 'review_requested' ? { requestedReviewer: { __typename: 'User', login: String(one.detail?.reviewer ?? ''), name: nameOf(pulls, pull.repo, String(one.detail?.reviewer ?? '')), avatarUrl: null } } : {}),
      },
    });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at)).map((item) => item.node);
}

function checkNode(check: CheckInfo, required: boolean) {
  if (check.source === 'status') {
    const state = check.status !== 'completed' ? 'PENDING' : check.conclusion === 'success' ? 'SUCCESS' : 'FAILURE';
    return { __typename: 'StatusContext', id: `SC_${hash(check.name)}`, context: check.name, state, targetUrl: check.url, description: check.summary ?? null, createdAt: check.completedAt ?? now(), isRequired: required };
  }
  return {
    __typename: 'CheckRun',
    databaseId: check.jobId ? Number(check.jobId) : idOf(check.name),
    name: check.name,
    status: check.status.toUpperCase(),
    conclusion: check.conclusion ? check.conclusion.toUpperCase() : null,
    detailsUrl: check.url,
    startedAt: (check as CheckInfo & { startedAt?: string | null }).startedAt ?? null,
    completedAt: check.completedAt ?? null,
    title: null,
    summary: check.summary ?? null,
    isRequired: required,
    checkSuite: { app: { slug: check.jobId ? 'github-actions' : 'ci' } },
    annotations: { totalCount: (check as CheckInfo & { annotations?: number }).annotations ?? 0 },
  };
}

// --- the fake's model ------------------------------------------------------------------------------

/** What the repo page's search reads of the fake: each pull request at its head, its checks, reviews, requests and comments. */
function searchState(fake: FakeGithubState, pulls: FakePullsState): FakeSearchState {
  const pullOf = (repo: string, number: number) => fake.pulls.find((one) => one.repo === repo && one.number === number);
  return {
    pulls: fake.pulls.map((pull) => ({ ...pull, headSha: headOf(fake, pull) })),
    checks: (repo, sha) => repoOf(fake, repo)?.checks.get(sha) ?? [],
    reviews: (repo, number) => {
      const pull = pullOf(repo, number);
      return pull ? latestReviews(pulls, pull).flatMap((review) => (review.state === 'APPROVED' || review.state === 'CHANGES_REQUESTED' ? [{ author: review.author, state: review.state }] : [])) : [];
    },
    requested: (repo, number) => [...(pulls.requested.get(`${repo}#${number}`) ?? [])],
    reviewDecision: (repo, number) => {
      const pull = pullOf(repo, number);
      return pull ? (reviewDecisionOf(pulls, pull) as ReturnType<FakeSearchState['reviewDecision']>) : null;
    },
    comments: (repo, number) =>
      pulls.issueComments.filter((one) => one.repo === repo && one.number === number).length +
      pulls.threads.filter((one) => one.repo === repo && one.number === number).reduce((sum, thread) => sum + thread.comments.length, 0),
  };
}

function repoOf(fake: FakeGithubState, repo: string) {
  return fake.repos.get(repo.toLowerCase()) ?? null;
}

/** An open pull request's head follows its branch, as GitHub's does. */
export function headOf(fake: FakeGithubState, pull: FakeGithubState['pulls'][number]): string {
  if (pull.state !== 'open' || pull.merged) return pull.headSha;
  return repoOf(fake, pull.repo)?.branches.get(pull.headRef)?.sha ?? pull.headSha;
}

function checksAt(fake: FakeGithubState, pull: FakeGithubState['pulls'][number]): CheckInfo[] {
  const repo = repoOf(fake, pull.repo)!;
  return repo.checks.get(headOf(fake, pull)) ?? [];
}

/** GitHub's `mergeStateStatus`: as a test set it (`mergeableStates`), else from the draft, checks, reviews and base. */
export function mergeStateOf(fake: FakeGithubState, pulls: FakePullsState, pull: FakeGithubState['pulls'][number]): string {
  const key = `${pull.repo}#${pull.number}`;
  const set = fake.mergeableStates.get(key);
  if (set) return set.toUpperCase();
  if (pull.draft) return 'DRAFT';
  if ((pulls.behind.get(key) ?? 0) > 0) return 'BEHIND';
  const required = pulls.required.get(pull.repo) ?? new Set<string>();
  const checks = checksAt(fake, pull);
  const failed = checks.filter((check) => check.status === 'completed' && check.conclusion !== 'success' && check.conclusion !== 'skipped' && check.conclusion !== 'neutral');
  const pending = checks.filter((check) => check.status !== 'completed');
  if (failed.some((check) => required.has(check.name)) || pending.some((check) => required.has(check.name))) return 'BLOCKED';
  const decision = reviewDecisionOf(pulls, pull);
  if (decision === 'REVIEW_REQUIRED' || decision === 'CHANGES_REQUESTED') return 'BLOCKED';
  if (failed.length || pending.length) return 'UNSTABLE';
  return 'CLEAN';
}

function latestReviews(pulls: FakePullsState, pull: FakeGithubState['pulls'][number]): FakeReview[] {
  const latest = new Map<string, FakeReview>();
  for (const review of pulls.reviews.filter((one) => one.repo === pull.repo && one.number === pull.number)) {
    const before = latest.get(review.author);
    // A Comment review doesn't replace an approval or a change request, as on GitHub.
    if (!before || review.state !== 'COMMENTED' || before.state === 'COMMENTED') latest.set(review.author, review);
  }
  return [...latest.values()];
}

function reviewDecisionOf(pulls: FakePullsState, pull: FakeGithubState['pulls'][number]): string | null {
  const latest = latestReviews(pulls, pull);
  if (latest.some((review) => review.state === 'CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  if (latest.some((review) => review.state === 'APPROVED')) return 'APPROVED';
  return pulls.reviewRequired.has(`${pull.repo}#${pull.number}`) ? 'REVIEW_REQUIRED' : null;
}

function merge(fake: FakeGithubState, pulls: FakePullsState, pull: FakeGithubState['pulls'][number], method: Method, who: { by: string; login: string }, message: string): void {
  const head = headOf(fake, pull);
  pull.headSha = head;
  pull.state = 'closed';
  pull.merged = true;
  pull.mergedAt = now();
  fake.merges.push({ repo: pull.repo, number: pull.number, sha: head, message, method, actingFor: who.by });
  event(pulls, `${pull.repo}#${pull.number}`, 'merged', who.login, { method });
  pulls.autoMerge.delete(`${pull.repo}#${pull.number}`);
}

interface FakeFile {
  sha: string;
  filename: string;
  status: 'added' | 'modified' | 'removed';
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
}

/** The pull request's files: its head branch against its base, as GitHub's `/files` lists them. */
export function pullFiles(fake: FakeGithubState, pull: FakeGithubState['pulls'][number]): FakeFile[] {
  const repo = repoOf(fake, pull.repo)!;
  const base = repo.branches.get(pull.baseRef);
  const head = repo.branches.get(pull.headRef) ?? [...repo.branches.values()].find((branch) => branch.sha === pull.headSha);
  if (!base || !head) return [];
  const files: FakeFile[] = [];
  for (const [path, content] of [...head.files].sort(([a], [b]) => a.localeCompare(b))) {
    const before = base.files.get(path);
    if (before !== undefined && String(before) === String(content)) continue;
    const patch = linePatch(before === undefined ? '' : String(before), String(content));
    files.push({ sha: hash(String(content)), filename: path, status: before === undefined ? 'added' : 'modified', additions: patch.additions, deletions: patch.deletions, changes: patch.additions + patch.deletions, patch: patch.text });
  }
  for (const [path, content] of base.files) {
    if (head.files.has(path)) continue;
    const patch = linePatch(String(content), '');
    files.push({ sha: hash(''), filename: path, status: 'removed', additions: 0, deletions: patch.deletions, changes: patch.deletions, patch: patch.text });
  }
  return files;
}

/** The pull request's commits, oldest first: one per commit its branch is ahead, the last its head. */
export function pullCommits(fake: FakeGithubState, pull: FakeGithubState['pulls'][number]) {
  const repo = repoOf(fake, pull.repo)!;
  const head = repo.branches.get(pull.headRef);
  const sha = headOf(fake, pull);
  const count = Math.max(1, head?.ahead ?? 1);
  const date = head?.date ?? pull.createdAt ?? now();
  return Array.from({ length: count }, (_, index) => {
    const last = index === count - 1;
    return {
      sha: last ? sha : hash(sha, String(index)),
      commit: { message: last ? (head?.message ?? 'Work') : `Work on ${pull.headRef} (${index + 1})`, author: { name: head?.author ?? 'Sam Taylor', date } },
      author: null,
      parents: [],
    };
  });
}

/** Whether a line is in the pull request's diff on that side. */
function lineInDiff(fake: FakeGithubState, pull: FakeGithubState['pulls'][number], path: string, line: number, side: 'LEFT' | 'RIGHT'): boolean {
  if (!Number.isInteger(line) || line < 1) return false;
  const file = pullFiles(fake, pull).find((one) => one.filename === path);
  if (!file?.patch) return false;
  const lines = linesOf(file.patch);
  return lines.some((one) => (side === 'RIGHT' ? one.newLine === line : one.oldLine === line));
}

function linesOf(patch: string): Array<{ oldLine: number | null; newLine: number | null }> {
  const out: Array<{ oldLine: number | null; newLine: number | null }> = [];
  let oldLine = 0;
  let newLine = 0;
  for (const line of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      continue;
    }
    if (line.startsWith('+')) out.push({ oldLine: null, newLine: newLine++ });
    else if (line.startsWith('-')) out.push({ oldLine: oldLine++, newLine: null });
    else out.push({ oldLine: oldLine++, newLine: newLine++ });
  }
  return out;
}

/** A unified diff of two texts, line by line in place, as one hunk: enough for the fake. */
function linePatch(before: string, after: string): { text: string; additions: number; deletions: number } {
  const old = before ? before.replace(/\n$/, '').split('\n') : [];
  const now_ = after ? after.replace(/\n$/, '').split('\n') : [];
  const lines: string[] = [];
  let additions = 0;
  let deletions = 0;
  for (let index = 0; index < Math.max(old.length, now_.length); index += 1) {
    if (old[index] === now_[index]) lines.push(` ${now_[index]}`);
    else {
      if (old[index] !== undefined) {
        lines.push(`-${old[index]}`);
        deletions += 1;
      }
      if (now_[index] !== undefined) {
        lines.push(`+${now_[index]}`);
        additions += 1;
      }
    }
  }
  return { text: `@@ -${old.length ? 1 : 0},${old.length} +${now_.length ? 1 : 0},${now_.length} @@\n${lines.join('\n')}`, additions, deletions };
}

function pullJson(fake: FakeGithubState, pulls: FakePullsState, pull: FakeGithubState['pulls'][number]) {
  const repo = repoOf(fake, pull.repo)!;
  const files = pullFiles(fake, pull);
  return {
    number: pull.number,
    node_id: pullNodeId(pull),
    html_url: pull.url,
    title: pull.title,
    body: pull.body,
    state: pull.state,
    draft: pull.draft,
    merged: pull.merged,
    merged_at: pull.mergedAt,
    user: { login: pull.author ?? 'ghost' },
    head: { ref: pull.headRef, sha: headOf(fake, pull), repo: { full_name: pull.headRepo ?? repo.repo } },
    base: { ref: pull.baseRef, sha: repo.branches.get(pull.baseRef)?.sha ?? '', repo: { full_name: repo.repo } },
    mergeable_state: mergeStateOf(fake, pulls, pull).toLowerCase(),
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    changed_files: files.length,
    commits: pullCommits(fake, pull).length,
    created_at: pull.createdAt,
    updated_at: pull.updatedAt,
  };
}

function newThread(pulls: FakePullsState, repo: string, number: number, at: Pick<FakeThread, 'path' | 'line' | 'side' | 'startLine' | 'startSide' | 'commitId'>): FakeThread {
  const thread: FakeThread = { id: `PRRT_${next(pulls)}`, repo, number, ...at, isResolved: false, isOutdated: false, resolvedBy: null, comments: [] };
  pulls.threads.push(thread);
  return thread;
}

function addComment(pulls: FakePullsState, thread: FakeThread, body: string, who: { by: string; login: string }, reviewId: number | null): FakeThreadComment {
  const id = next(pulls);
  const comment: FakeThreadComment = { id, nodeId: `PRRC_${id}`, body, author: who.login, by: who.by, createdAt: now(), updatedAt: now(), reviewId };
  thread.comments.push(comment);
  return comment;
}

function commentJson(pull: { url: string }, thread: FakeThread, comment: FakeThreadComment) {
  return {
    id: comment.id,
    node_id: comment.nodeId,
    body: comment.body,
    path: thread.path,
    line: thread.line,
    side: thread.side,
    start_line: thread.startLine,
    start_side: thread.startSide,
    commit_id: thread.commitId,
    user: { login: comment.author },
    created_at: comment.createdAt,
    updated_at: comment.updatedAt,
    html_url: `${pull.url}#discussion_r${comment.id}`,
    pull_request_review_id: comment.reviewId,
    in_reply_to_id: thread.comments[0]?.id !== comment.id ? thread.comments[0]?.id : undefined,
  };
}

/** A pull request's GraphQL id in the fake: its repo and number. */
export function pullNodeId(pull: { repo: string; number: number }): string {
  return `PR_${Buffer.from(`${pull.repo}#${pull.number}`).toString('base64url')}`;
}

function pullByNode(fake: FakeGithubState, id: string) {
  if (!id.startsWith('PR_')) return null;
  const [repo, number] = Buffer.from(id.slice(3), 'base64url').toString('utf8').split('#');
  return fake.pulls.find((one) => one.repo === repoOf(fake, repo ?? '')?.repo && one.number === Number(number)) ?? null;
}

function person(login: string) {
  return { login, avatarUrl: null, ...(login.endsWith('[bot]') ? { databaseId: idOf(login) } : { name: null, databaseId: idOf(login) }) };
}

function nameOf(pulls: FakePullsState, repo: string, login: string): string | null {
  return (pulls.collaborators.get(repo) ?? DEFAULT_COLLABORATORS).find((one) => one.login === login)?.name ?? null;
}

function event(pulls: FakePullsState, key: string, kind: string, by: string | null, detail?: Record<string, unknown>): void {
  const list = pulls.events.get(key) ?? [];
  list.push({ kind, at: now(), by, ...(detail ? { detail } : {}) });
  pulls.events.set(key, list);
}

function takeFailure(pulls: FakePullsState, key: string) {
  const failure = pulls.failNext.get(key) ?? null;
  if (failure) pulls.failNext.delete(key);
  return failure;
}

const data = (value: unknown): Answer => ({ status: 200, body: { data: value } });
const graphqlError = (message: string, type: string): Answer => ({ status: 200, body: { data: null, errors: [{ type, message }] } });
const notFound = (): Answer => ({ status: 404, body: { message: 'Not Found' } });
const unprocessable = (message: string): Answer => ({ status: 422, body: { message } });
const next = (pulls: FakePullsState) => (pulls.nextId += 1);
const now = () => new Date().toISOString();
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) ? value : null);
const hash = (...parts: string[]) => createHash('sha1').update(parts.join('\0')).digest('hex');
const idOf = (text: string) => parseInt(hash(text).slice(0, 8), 16);
