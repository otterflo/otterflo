import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DiffFile, FileViewed } from '@otterflo/diff';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, notFound } from '../../common/lib/errors.js';
import type { GithubAction } from '../../github/lib/github-actor.js';
import { GITHUB_PROVIDER, type GithubProvider, ProviderError } from '../../github/lib/github-provider.js';
import type { MirrorOp, MirrorRequest } from '../../github/lib/git-reads.js';
import { GithubCheckLogsService } from '../../github/services/github-check-logs.service.js';
import { MergeStatesService } from '../../github/services/merge-states.service.js';
import { RepoMirrorClient } from '../../github/services/repo-mirror.client.js';
import { cutCodePoints } from '../../search/lib/text.js';
import { wordsNow } from '../lib/file-words.js';
import { withoutFooter } from '../lib/footer.js';
import { githubPulls } from '../lib/github-pulls.js';
import {
  ASSIGNABLE_USERS,
  PULL_REQUEST_CHECKS,
  PULL_REQUEST_PAGE,
  PULL_REQUEST_THREADS,
  PULL_REQUEST_TIMELINE,
  VIEWER_FILES,
} from '../lib/graphql-operations.js';
import { allowedMethods, checkFailed, checkPassed, mergeBox } from '../lib/merge-box.js';
import { blobOf, diffFiles, type GithubFile } from '../lib/patches.js';
import { checksError, checksProblem } from '../lib/pull-list-trouble.js';
import { isBotLogin, type PeopleContext, type PostedBy, personOf, type RawPerson } from '../lib/pull-people.js';
import type {
  MergeMethod,
  PullAbility,
  PullAction,
  PullCheck,
  PullCheckLog,
  PullComment,
  PullCommit,
  PullCommits,
  PullFiles,
  PullPage,
  PullPerson,
  PullProblem,
  PullThreads,
  PullTimeline,
  Reviewer,
  ReviewThread,
  TimelineItem,
} from '../lib/pull-types.js';
import { PULL_ACTORS, PULL_VIEWS, type PullActors, type PullViews } from '../lib/seams.js';
import { ConversationAskService } from '../../github/services/conversation-ask.service.js';
import { PullGithubService, type PullCtx } from './pull-github.service.js';
import { type LinkedConversation, PullRecordsService } from './pull-records.service.js';

/** GitHub's pull request, as PullRequestPage reads it. */
export interface RawPull {
  id: string;
  number: number;
  url: string;
  title: string;
  body: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  locked: boolean;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  mergedBy: RawPerson | null;
  author: RawPerson | null;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  baseRefOid: string;
  isCrossRepository: boolean;
  mergeStateStatus: string | null;
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  commits: { totalCount: number };
  autoMergeRequest: { mergeMethod: string; enabledAt: string; enabledBy: RawPerson | null } | null;
  reviewRequests: { nodes: Array<{ requestedReviewer: (RawPerson & { __typename: string; slug?: string }) | null }> };
  latestReviews: { nodes: Array<{ id: string; state: string; submittedAt: string | null; author: RawPerson | null }> };
}

export interface RawRepo {
  nameWithOwner: string;
  mergeCommitAllowed: boolean;
  squashMergeAllowed: boolean;
  rebaseMergeAllowed: boolean;
  autoMergeAllowed: boolean;
  pullRequest: RawPull | null;
}

interface RawThread {
  id: string;
  path: string;
  line: number | null;
  startLine: number | null;
  originalLine: number | null;
  originalStartLine: number | null;
  diffSide: 'LEFT' | 'RIGHT';
  startDiffSide: 'LEFT' | 'RIGHT' | null;
  isResolved: boolean;
  isOutdated: boolean;
  resolvedBy: RawPerson | null;
  comments: { nodes: Array<{ id: string; databaseId: number; body: string; createdAt: string; updatedAt: string; url: string | null; author: RawPerson | null; pullRequestReview: { databaseId: number; state: string } | null }> };
}

type RawContext =
  | {
      __typename: 'CheckRun';
      databaseId: number;
      name: string;
      status: string;
      conclusion: string | null;
      detailsUrl: string | null;
      startedAt: string | null;
      completedAt: string | null;
      title: string | null;
      summary: string | null;
      isRequired: boolean | null;
      checkSuite: { app: { slug: string } | null } | null;
      annotations: { totalCount: number } | null;
    }
  | { __typename: 'StatusContext'; id: string; context: string; state: string; targetUrl: string | null; description: string | null; createdAt: string; isRequired: boolean | null };

/** Everything the page's parts share for one viewer. */
export interface PullView {
  ctx: PullCtx;
  repo: RawRepo;
  pull: RawPull;
  conversation: LinkedConversation | null;
  people: PeopleContext;
}

const ACTIONS: GithubAction[] = ['comment', 'line_comment', 'reply', 'review_comment', 'approve', 'request_changes', 'resolve', 'mark_viewed', 'request_reviewers', 'edit', 'close', 'update_branch', 'merge', 'auto_merge'];

/** At most this many files from GitHub's list (30 pages). */
const MAX_FILES = 3_000;

const SUMMARY_CHARS = 400;
/** A comment's whole text on the timeline, at most. GitHub takes 65,536 characters. */
const MAX_COMMENT = 20_000;

/** GraphQL's variables for one pull request. */
export const repoVars = (repo: string, number: number) => {
  const [owner, name] = repo.split('/');
  return { owner, name, number };
};

const reviewState = (state: string): Reviewer['state'] | null =>
  state === 'APPROVED' ? 'approved' : state === 'CHANGES_REQUESTED' ? 'changes_requested' : state === 'COMMENTED' ? 'commented' : state === 'DISMISSED' ? 'dismissed' : null;

const methodOf = (value: string | null | undefined): MergeMethod | null => {
  const lower = value?.toLowerCase();
  return lower === 'squash' || lower === 'merge' || lower === 'rebase' ? lower : null;
};

/**
 * The pull request page's reads (contracts/pull-request-review.md, "Reading"): the page, its files,
 * threads and drafts, timeline, checks and a failed job's log, commits, one commit's diff, and who
 * may be asked to review. Reads go as the App, kept for seconds; the viewer's own state (viewed
 * marks on GitHub) as the person.
 */
@Injectable()
export class PullReadsService {
  private readonly logger = new Logger(PullReadsService.name);

  constructor(
    private readonly github: PullGithubService,
    private readonly records: PullRecordsService,
    private readonly checkLogs: GithubCheckLogsService,
    private readonly mirror: RepoMirrorClient,
    private readonly ask: ConversationAskService,
    @Inject(PULL_ACTORS) private readonly actors: PullActors,
    @Inject(PULL_VIEWS) private readonly views: PullViews,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly mergeStates: MergeStatesService,
  ) {}

  // --- shared --------------------------------------------------------------------------------------

  /** The pull request as GitHub has it now (kept for seconds), with its conversation and people. */
  async view(actor: Actor, mountId: string, number: number, fresh = false): Promise<PullView> {
    const ctx = await this.github.open(actor, mountId, number);
    if (fresh) await this.github.changed(ctx.mount.repo, number);
    const data = await this.github
      .cached(ctx, 'page', () => this.readPage(ctx))
      .catch((error: unknown) => {
        if (error instanceof ProviderError && error.status === 404) return { repository: null };
        throw error;
      });
    const pull = data.repository?.pullRequest;
    if (!data.repository || !pull) throw notFound(`${ctx.mount.repo} has no pull request #${number}.`);
    const conversation = await this.records.conversation(mountId, number, actor.userId);
    const logins = new Set<string>();
    const add = (person: RawPerson | null | undefined) => person?.login && !isBotLogin(person.login) && logins.add(person.login);
    add(pull.author);
    add(pull.mergedBy);
    for (const review of pull.latestReviews.nodes) add(review.author);
    for (const request of pull.reviewRequests.nodes) add(request.requestedReviewer);
    const members = await this.actors.peopleByLogin(ctx.mount.workspaceId, [...logins]).catch(() => new Map<string, { userId: string; name: string }>());
    return { ctx, repo: data.repository, pull, conversation, people: { members: lowerKeys(members) } };
  }

  /** From GitHub. What it says of the merge is kept for the lists too (contracts/github.md, "Ready to merge"). */
  private async readPage(ctx: PullCtx): Promise<{ repository: RawRepo | null }> {
    const ref = { workspaceId: ctx.mount.workspaceId, mountId: ctx.mount.id, repo: ctx.mount.repo, number: ctx.number };
    const [row, data] = await Promise.all([
      this.mergeStates.row(ref).catch(() => null),
      this.github.graphql<{ repository: RawRepo | null }>(ctx, this.github.reader, PULL_REQUEST_PAGE, repoVars(ctx.mount.repo, ctx.number)),
    ]);
    const pull = data.repository?.pullRequest;
    if (!pull) return data;
    const { headRefOid: headSha, baseRefName: baseRef, updatedAt, additions, deletions, changedFiles: files } = pull;
    const answer = { open: pull.state === 'OPEN', state: pull.mergeStateStatus?.toLowerCase() ?? null, headSha, baseRef, updatedAt, additions, deletions, files };
    await this.mergeStates.said(ref, row, answer).catch((error: unknown) => this.logger.warn(`Whether ${ref.repo}#${ref.number} merges: ${error instanceof Error ? error.message : String(error)}`));
    return data;
  }

  /** What the viewer may do, as `actorFor` would decide each action. */
  async abilities(actor: Actor, view: PullView, isAuthor: boolean): Promise<Record<PullAction, PullAbility>> {
    const user = { userId: actor.userId, name: displayName(actor) };
    const base = { user, workspaceId: view.ctx.mount.workspaceId, conversationPersonId: view.conversation?.personId ?? null };
    const entries = await Promise.all(ACTIONS.map(async (action) => [action, await this.actors.canAct({ ...base, action })] as const));
    const can = Object.fromEntries(entries) as Record<PullAction, PullAbility>;
    const open = view.pull.state === 'OPEN';
    if (isAuthor) {
      for (const action of ['approve', 'request_changes'] as const) can[action] = { allowed: false, actsAs: null, reason: "You can't approve your own pull request." };
    }
    if (!open) {
      for (const action of ['merge', 'auto_merge', 'update_branch'] as const) can[action] = { ...can[action], allowed: false, reason: can[action].reason ?? 'This pull request is closed.' };
    }
    // The App never merges or updates a fork's pull request (contracts/pull-request-review.md, "Merging").
    if (view.pull.isCrossRepository) {
      for (const action of ['merge', 'auto_merge', 'update_branch'] as const) {
        if (can[action].actsAs === 'app') can[action] = { allowed: false, actsAs: null, reason: "This pull request comes from a fork, so Otterflo's app doesn't merge it. Connect GitHub to merge it as yourself." };
      }
    }
    can.rewrite = { allowed: can.edit.allowed, actsAs: null, reason: can.edit.reason };
    can.fix = await this.fixAbility(actor, view);
    return can;
  }

  private async fixAbility(actor: Actor, view: PullView): Promise<PullAbility> {
    if (!view.conversation) return { allowed: false, actsAs: null, reason: 'No Otterflo conversation is linked to this pull request.' };
    if (view.pull.isCrossRepository) return { allowed: false, actsAs: null, reason: 'This pull request comes from a fork.' };
    if (view.pull.state !== 'OPEN') return { allowed: false, actsAs: null, reason: 'This pull request is closed.' };
    const may = await this.ask.mayAsk(view.conversation.branchId, actor.userId).catch(() => false);
    return may ? { allowed: true, actsAs: null, reason: null } : { allowed: false, actsAs: null, reason: "Only people who can work in this pull request's conversation can ask Otterflo." };
  }

  // --- the page ------------------------------------------------------------------------------------

  async page(actor: Actor, mountId: string, number: number): Promise<PullPage> {
    const view = await this.view(actor, mountId, number);
    const { ctx, pull, repo, conversation, people } = view;
    const [{ checks, problem }, threads, posted, bodyBy, account] = await Promise.all([
      this.checksOrWhy(view),
      this.rawThreads(ctx).catch(() => [] as RawThread[]),
      this.records.postedBy(mountId, number),
      this.records.bodyBy(mountId, number),
      this.actors.account(actor.userId).catch(() => ({ available: false, connected: false, login: null, needsReconnect: false })),
    ]);
    const author = personOf(pull.author, people);
    // Written on GitHub: Otterflo knows the pull request's author by name, not who edited it.
    if (bodyBy?.source === 'github' && !bodyBy.name) bodyBy.name = author?.otterflo?.name ?? author?.name ?? author?.login ?? null;
    const isAuthor = !!account.login && !!pull.author?.login && account.login.toLowerCase() === pull.author.login.toLowerCase();
    const can = await this.abilities(actor, view, isAuthor);
    const reviewers = this.reviewersOf(pull, people, posted);
    const state = pull.state === 'MERGED' ? 'merged' : pull.state === 'OPEN' ? 'open' : 'closed';
    const status = (pull.mergeStateStatus ?? '').toUpperCase();
    const [behind, conflicts] = await Promise.all([
      state === 'open' && status === 'BEHIND' ? this.behind(ctx, pull) : Promise.resolve(null),
      state === 'open' && status === 'DIRTY' ? this.conflicts(ctx, pull) : Promise.resolve(null),
    ]);
    const auto = pull.autoMergeRequest;
    const mergedBy = personOf(pull.mergedBy, people);
    const merge = mergeBox({
      repo: ctx.mount.repo,
      state,
      draft: pull.isDraft,
      mergeStateStatus: pull.mergeStateStatus,
      reviewDecision: decisionOf(pull.reviewDecision),
      baseBranch: pull.baseRefName,
      checks,
      reviews: reviewers.map((reviewer) => ({ state: reviewer.state, person: reviewer.person })),
      methods: allowedMethods(repo),
      autoMergeAllowed: repo.autoMergeAllowed,
      autoMerge: auto ? { method: methodOf(auto.mergeMethod) ?? 'merge', by: personOf(auto.enabledBy, people), at: auto.enabledAt } : null,
      behindBy: behind?.count ?? null,
      baseCommits: behind?.commits ?? [],
      conflicts,
      viewerCanMerge: can.merge.allowed,
      mergedBy,
      mergedWith: state === 'merged' ? await this.mergedWith(view) : null,
    });
    const unresolved = threads.filter((thread) => !thread.isResolved).length;
    return {
      mountId,
      repo: ctx.mount.repo,
      number,
      url: pull.url,
      nodeId: pull.id,
      title: pull.title,
      body: pull.body ?? '',
      bodyBy,
      state,
      draft: pull.isDraft,
      locked: pull.locked,
      headBranch: pull.headRefName,
      baseBranch: pull.baseRefName,
      headSha: pull.headRefOid,
      baseSha: pull.baseRefOid,
      fromFork: pull.isCrossRepository,
      author,
      madeBy: conversation ? { agent: conversation.agent, person: conversation.personId ? { userId: conversation.personId, name: conversation.personName ?? 'Someone' } : null } : null,
      createdAt: pull.createdAt,
      updatedAt: pull.updatedAt,
      mergedAt: pull.mergedAt,
      mergedBy,
      conversation: conversation?.view ?? null,
      counts: {
        files: pull.changedFiles,
        additions: pull.additions,
        deletions: pull.deletions,
        commits: pull.commits.totalCount,
        checks: checks.length,
        threads: threads.length,
        unresolvedThreads: unresolved,
      },
      checks: {
        total: checks.length,
        passed: checks.filter(checkPassed).length,
        failed: checks.filter(checkFailed).length,
        running: checks.filter((check) => check.status !== 'completed').length,
        items: checks,
        problem,
      },
      reviewers,
      reviewDecision: decisionOf(pull.reviewDecision),
      merge,
      viewer: {
        userId: actor.userId,
        name: displayName(actor),
        isAuthor,
        github: { available: account.available, connected: account.connected, login: account.login, needsReconnect: account.needsReconnect },
        can,
      },
      watch: conversation ? { on: conversation.watch, stoppedReason: conversation.watchStoppedReason } : null,
    };
  }

  reviewersOf(pull: RawPull, people: PeopleContext, posted: ReadonlyMap<string, PostedBy>): Reviewer[] {
    const out: Reviewer[] = [];
    const seen = new Set<string>();
    for (const review of pull.latestReviews.nodes) {
      const state = reviewState(review.state);
      if (!state || !review.author?.login) continue;
      const databaseId = /(\d+)$/.exec(review.id)?.[1] ?? '';
      const person = personOf(review.author, people, posted.get(databaseId) ?? null);
      if (!person) continue;
      seen.add(review.author.login.toLowerCase());
      out.push({ person, team: null, state, at: review.submittedAt });
    }
    for (const request of pull.reviewRequests.nodes) {
      const reviewer = request.requestedReviewer;
      if (!reviewer) continue;
      if (reviewer.__typename === 'Team') {
        out.push({ person: { login: reviewer.slug ?? '', name: reviewer.name ?? reviewer.slug ?? null, avatarUrl: null, kind: 'person', otterflo: null, agent: null }, team: { slug: reviewer.slug ?? '', name: reviewer.name ?? reviewer.slug ?? '' }, state: 'waiting', at: null });
        continue;
      }
      if (!reviewer.login || seen.has(reviewer.login.toLowerCase())) {
        // Asked again after reviewing: waiting again.
        const found = out.find((one) => one.person.login.toLowerCase() === reviewer.login?.toLowerCase());
        if (found) found.state = 'waiting';
        continue;
      }
      const person = personOf(reviewer, people);
      if (person) out.push({ person, team: null, state: 'waiting', at: null });
    }
    return out;
  }

  // --- files ---------------------------------------------------------------------------------------

  async files(actor: Actor, mountId: string, number: number, path: string | null): Promise<PullFiles> {
    const view = await this.view(actor, mountId, number);
    const { ctx, pull } = view;
    const raw = await this.github.cached(ctx, `files@${pull.headRefOid}`, () => this.rawFiles(ctx));
    let files = diffFiles(raw);
    if (path !== null) {
      files = files.filter((file) => file.path === path);
      if (!files.length) throw notFound(`${path} isn't changed in #${number}.`);
    }
    const [viewed, words] = await Promise.all([this.viewedOf(actor, view, files), this.records.fileWords(mountId, number)]);
    const shown = files.slice(0, 1_000);
    const more = files.slice(1_000);
    return {
      baseSha: pull.baseRefOid,
      headSha: pull.headRefOid,
      source: 'github',
      stats: {
        files: files.length,
        additions: files.reduce((sum, file) => sum + file.additions, 0),
        deletions: files.reduce((sum, file) => sum + file.deletions, 0),
      },
      files: shown,
      moreFiles: more.length ? { count: more.length, additions: more.reduce((sum, file) => sum + file.additions, 0), deletions: more.reduce((sum, file) => sum + file.deletions, 0) } : null,
      viewed,
      words: wordsNow(words, shown),
    };
  }

  /** GitHub's list of the pull request's files, 100 a page, at most 3,000. */
  async rawFiles(ctx: PullCtx): Promise<GithubFile[]> {
    const out: GithubFile[] = [];
    for (let page = 1; out.length < MAX_FILES; page += 1) {
      const batch = await this.github.call<GithubFile[]>(ctx, this.github.reader, githubPulls.files(ctx.mount.repo, ctx.number, page));
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out.slice(0, MAX_FILES);
  }

  /** The viewer's marks: Otterflo's (by the head branch), and GitHub's for a connected person. */
  private async viewedOf(actor: Actor, view: PullView, files: readonly DiffFile[]): Promise<Record<string, FileViewed>> {
    const marks = await this.views.marks({
      userId: actor.userId,
      mountId: view.ctx.mount.id,
      branch: view.pull.headRefName,
      files: files.map((file) => ({ path: file.path, blobSha: blobOf(file) })),
    });
    const acting = await this.actors.canAct({ user: { userId: actor.userId, name: displayName(actor) }, workspaceId: view.ctx.mount.workspaceId, action: 'mark_viewed', conversationPersonId: view.conversation?.personId ?? null });
    if (acting.actsAs !== 'person') return marks;
    try {
      const person = await this.actors.actorFor({ user: { userId: actor.userId, name: displayName(actor) }, workspaceId: view.ctx.mount.workspaceId, action: 'mark_viewed', conversationPersonId: view.conversation?.personId ?? null });
      const data = await this.github.graphql<{ repository: { pullRequest: { files: { nodes: Array<{ path: string; viewerViewedState: string }> } } | null } | null }>(
        view.ctx,
        person,
        VIEWER_FILES,
        repoVars(view.ctx.mount.repo, view.ctx.number),
      );
      for (const node of data.repository?.pullRequest?.files.nodes ?? []) {
        if (marks[node.path]) continue;
        if (node.viewerViewedState === 'VIEWED') marks[node.path] = { viewed: true, stale: false };
        else if (node.viewerViewedState === 'DISMISSED') marks[node.path] = { viewed: false, stale: true };
      }
    } catch (error) {
      this.logger.debug(`GitHub's viewed marks for ${view.ctx.mount.repo}#${view.ctx.number}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return marks;
  }

  // --- threads -------------------------------------------------------------------------------------

  async threads(actor: Actor, mountId: string, number: number): Promise<PullThreads> {
    const view = await this.view(actor, mountId, number);
    const [raw, posted, drafts] = await Promise.all([this.rawThreads(view.ctx), this.records.postedBy(mountId, number), this.records.draftsOf(actor.userId, mountId, number)]);
    const user = { userId: actor.userId, name: displayName(actor) };
    const base = { user, workspaceId: view.ctx.mount.workspaceId, conversationPersonId: view.conversation?.personId ?? null };
    const [reply, resolve] = await Promise.all([this.actors.canAct({ ...base, action: 'reply' }), this.actors.canAct({ ...base, action: 'resolve' })]);
    const members = await this.membersFor(view, raw.flatMap((thread) => thread.comments.nodes.map((comment) => comment.author)));
    return { threads: raw.map((thread) => this.threadView(thread, members, posted, reply.allowed, resolve.allowed)), drafts };
  }

  threadView(thread: RawThread, people: PeopleContext, posted: ReadonlyMap<string, PostedBy>, canReply: boolean, canResolve: boolean): ReviewThread {
    const line = thread.line ?? thread.originalLine ?? 1;
    const startLine = thread.line ? thread.startLine : thread.originalStartLine;
    return {
      id: thread.id,
      anchor: {
        path: thread.path,
        side: thread.diffSide ?? 'RIGHT',
        line,
        ...(startLine && startLine !== line ? { startLine, startSide: thread.startDiffSide ?? thread.diffSide ?? 'RIGHT' } : {}),
      },
      isResolved: thread.isResolved,
      isOutdated: thread.isOutdated,
      resolvedBy: personOf(thread.resolvedBy, people),
      comments: thread.comments.nodes.map((comment) => this.commentView(comment, people, posted)),
      viewerCanReply: canReply,
      viewerCanResolve: canResolve,
    };
  }

  commentView(comment: RawThread['comments']['nodes'][number], people: PeopleContext, posted: ReadonlyMap<string, PostedBy>): PullComment {
    // A review's line comments are recorded under their review.
    const record = posted.get(String(comment.databaseId)) ?? (comment.pullRequestReview ? posted.get(String(comment.pullRequestReview.databaseId)) : undefined) ?? null;
    const author = personOf(comment.author, people, record) ?? ghost();
    return {
      id: String(comment.databaseId),
      nodeId: comment.id,
      author,
      body: comment.body,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      url: comment.url,
      review: comment.pullRequestReview ? { id: String(comment.pullRequestReview.databaseId), state: comment.pullRequestReview.state.toLowerCase() } : null,
    };
  }

  /** Every review thread, 100 at a time. */
  async rawThreads(ctx: PullCtx): Promise<RawThread[]> {
    return this.github.cached(ctx, 'threads', async () => {
      const out: RawThread[] = [];
      let after: string | null = null;
      for (let page = 0; page < 20; page += 1) {
        type Answer = { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: RawThread[] } } | null } | null };
        const data: Answer = await this.github.graphql<Answer>(ctx, this.github.reader, PULL_REQUEST_THREADS, { ...repoVars(ctx.mount.repo, ctx.number), after });
        const threads = data.repository?.pullRequest?.reviewThreads;
        if (!threads) break;
        out.push(...threads.nodes);
        if (!threads.pageInfo.hasNextPage) break;
        after = threads.pageInfo.endCursor;
      }
      return out;
    });
  }

  // --- the timeline --------------------------------------------------------------------------------

  async timeline(actor: Actor, mountId: string, number: number, cursor: string | null): Promise<PullTimeline> {
    const view = await this.view(actor, mountId, number);
    const { ctx } = view;
    type Node = Record<string, any> & { __typename: string };
    type Answer = { repository: { pullRequest: { createdAt: string; author: RawPerson | null; timelineItems: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } } | null } | null };
    const data = await this.github.cached(ctx, `timeline@${cursor ?? ''}`, () =>
      this.github.graphql<Answer>(ctx, this.github.reader, PULL_REQUEST_TIMELINE, { ...repoVars(ctx.mount.repo, number), after: cursor }),
    );
    const pull = data.repository?.pullRequest;
    if (!pull) throw notFound(`${ctx.mount.repo} has no pull request #${number}.`);
    const posted = await this.records.postedBy(mountId, number);
    const nodes = pull.timelineItems.nodes;
    const people = await this.membersFor(view, [pull.author, ...nodes.map((node) => node.author ?? node.actor ?? node.commit?.author?.user)]);
    const items: TimelineItem[] = [];
    if (!cursor) items.push({ kind: 'opened', at: pull.createdAt, by: personOf(pull.author, people), detail: null });
    // Pushes: commits in a row from the same push are one item.
    let pushed: TimelineItem | null = null;
    for (const node of nodes) {
      const item = timelineItem(node, people, posted);
      if (!item) continue;
      if (item.kind === 'pushed') {
        if (pushed) {
          (pushed.detail!.commits as unknown[]).push(...(item.detail!.commits as unknown[]));
          pushed.at = item.at;
          continue;
        }
        pushed = item;
      } else pushed = null;
      items.push(item);
    }
    // Otterflo's own item: how the checks on the head ended.
    if (!pull.timelineItems.pageInfo.hasNextPage) {
      const checks = await this.checksOf(view).catch(() => [] as PullCheck[]);
      if (checks.length && checks.every((check) => check.status === 'completed')) {
        const failed = checks.filter(checkFailed);
        const at = checks.map((check) => check.completedAt ?? '').sort().at(-1) || view.pull.updatedAt;
        items.push({ kind: 'checks', at, by: null, detail: { state: failed.length ? 'failed' : 'passed', names: (failed.length ? failed : checks).map((check) => check.name) } });
      }
    }
    items.sort((a, b) => a.at.localeCompare(b.at));
    return { items, nextCursor: pull.timelineItems.pageInfo.hasNextPage ? pull.timelineItems.pageInfo.endCursor : null };
  }

  // --- checks --------------------------------------------------------------------------------------

  async checks(actor: Actor, mountId: string, number: number): Promise<{ headSha: string; checks: PullCheck[] }> {
    const view = await this.view(actor, mountId, number);
    try {
      return { headSha: view.pull.headRefOid, checks: await this.checksOf(view) };
    } catch (error) {
      // A bug is nobody's refusal.
      if (!(error instanceof AppError || error instanceof ProviderError)) throw error;
      throw checksError(error, await this.github.whereOf(view.ctx));
    }
  }

  /** The checks on the head, or why they can't be read. */
  private async checksOrWhy(view: PullView): Promise<{ checks: PullCheck[]; problem: PullProblem | null }> {
    try {
      return { checks: await this.checksOf(view), problem: null };
    } catch (error) {
      return { checks: [], problem: checksProblem(error, await this.github.whereOf(view.ctx)) };
    }
  }

  /** The check runs and statuses on the head, with whether each is required. */
  async checksOf(view: PullView): Promise<PullCheck[]> {
    const { ctx } = view;
    type Answer = { repository: { pullRequest: { headRefOid: string; commits: { nodes: Array<{ commit: { oid: string; statusCheckRollup: { contexts: { nodes: RawContext[] } } | null } }> } } | null } | null };
    const data = await this.github.cached(ctx, `checks@${view.pull.headRefOid}`, () => this.github.graphql<Answer>(ctx, this.github.reader, PULL_REQUEST_CHECKS, repoVars(ctx.mount.repo, ctx.number)));
    const contexts = data.repository?.pullRequest?.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
    return contexts.map(checkView);
  }

  async checkLog(actor: Actor, mountId: string, number: number, checkId: string): Promise<PullCheckLog> {
    const view = await this.view(actor, mountId, number);
    const check = (await this.checksOf(view)).find((one) => one.id === checkId);
    if (!check?.logAvailable) throw notFound("This check has no log Otterflo can read.");
    const logs = await this.checkLogs.forFailed(view.ctx.link, view.ctx.mount.repo, view.pull.headRefOid, [check.name]);
    const log = logs[0];
    if (!log) throw notFound("This check's log can't be read right now.");
    return { name: check.name, lines: log.tail.split('\n'), truncated: log.truncated, url: check.url };
  }

  // --- commits -------------------------------------------------------------------------------------

  async commits(actor: Actor, mountId: string, number: number): Promise<PullCommits> {
    const view = await this.view(actor, mountId, number);
    const { ctx } = view;
    const raw = await this.github.cached(ctx, `commits@${view.pull.headRefOid}`, async () => {
      const out: GithubCommit[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const batch = await this.github.call<GithubCommit[]>(ctx, this.github.reader, githubPulls.commits(ctx.mount.repo, number, page));
        out.push(...batch);
        if (batch.length < 100) break;
      }
      return out;
    });
    const people = await this.membersFor(view, raw.map((commit) => commit.author));
    const commits: PullCommit[] = raw.map((commit) => ({
      sha: commit.sha,
      subject: commit.commit.message.split('\n')[0] ?? '',
      author: personOf(commit.author, people) ?? (commit.commit.author?.name ? { login: '', name: commit.commit.author.name, avatarUrl: null, kind: 'person', otterflo: null, agent: null } : null),
      date: commit.commit.author?.date ?? null,
    }));
    return { commits, total: view.pull.commits.totalCount };
  }

  async commit(actor: Actor, mountId: string, number: number, sha: string) {
    if (!/^[0-9a-f]{7,40}$/i.test(sha)) throw notFound('Commit not found.');
    const view = await this.view(actor, mountId, number);
    const { ctx } = view;
    let raw: GithubCommit & { files?: GithubFile[]; parents?: Array<{ sha: string }> };
    try {
      raw = await this.github.call(ctx, this.github.reader, githubPulls.commit(ctx.mount.repo, sha));
    } catch (error) {
      if (error instanceof ProviderError && (error.status === 404 || error.status === 422)) throw notFound('Commit not found.');
      throw error;
    }
    const files = diffFiles(raw.files ?? []);
    const [subject, ...rest] = raw.commit.message.split('\n');
    return {
      scope: 'commit' as const,
      mountId,
      repo: ctx.mount.repo,
      base: { ref: null, sha: raw.parents?.[0]?.sha ?? '' },
      head: { ref: null, sha: raw.sha },
      pushed: true,
      source: 'github' as const,
      stats: { files: files.length, additions: files.reduce((sum, file) => sum + file.additions, 0), deletions: files.reduce((sum, file) => sum + file.deletions, 0) },
      files,
      moreFiles: null,
      commit: { sha: raw.sha, subject: subject ?? '', body: rest.join('\n').trim() || null, author: raw.commit.author?.name ?? null, date: raw.commit.author?.date ?? null },
    };
  }

  // --- reviewers -----------------------------------------------------------------------------------

  async candidates(actor: Actor, mountId: string, number: number, q: string): Promise<{ people: PullPerson[] }> {
    const view = await this.view(actor, mountId, number);
    const { ctx } = view;
    const data = await this.github.graphql<{ repository: { assignableUsers: { nodes: RawPerson[] } } | null }>(ctx, this.github.reader, ASSIGNABLE_USERS, {
      owner: ctx.mount.repo.split('/')[0],
      name: ctx.mount.repo.split('/')[1],
      query: q.trim().slice(0, 100) || null,
    });
    const nodes = (data.repository?.assignableUsers.nodes ?? []).filter((one) => one.login && one.login.toLowerCase() !== view.pull.author?.login?.toLowerCase());
    const people = await this.membersFor(view, nodes);
    return { people: nodes.map((node) => personOf(node, people)).filter((one): one is PullPerson => !!one) };
  }

  // --- helpers -------------------------------------------------------------------------------------

  private async membersFor(view: PullView, raw: ReadonlyArray<RawPerson | null | undefined>): Promise<PeopleContext> {
    const logins = [...new Set(raw.flatMap((one) => (one?.login && !isBotLogin(one.login) && !view.people.members.has(one.login.toLowerCase()) ? [one.login] : [])))];
    if (!logins.length) return view.people;
    const found = await this.actors.peopleByLogin(view.ctx.mount.workspaceId, logins).catch(() => new Map<string, { userId: string; name: string }>());
    return { members: new Map([...view.people.members, ...lowerKeys(found)]) };
  }

  /** The base's new commits the head lacks: GitHub's compare of `head...base`. */
  private async behind(ctx: PullCtx, pull: RawPull): Promise<{ count: number; commits: Array<{ sha: string; subject: string }> } | null> {
    try {
      const compared = await this.github.cached(ctx, `behind@${pull.headRefOid}`, () =>
        this.github.call<{ ahead_by: number; commits?: Array<{ sha: string; commit: { message: string } }> }>(ctx, this.github.reader, githubPulls.compare(ctx.mount.repo, pull.headRefOid, pull.baseRefName)),
      );
      return { count: compared.ahead_by, commits: (compared.commits ?? []).slice(-5).map((commit) => ({ sha: commit.sha, subject: commit.commit.message.split('\n')[0] ?? '' })) };
    } catch {
      return null;
    }
  }

  /** The conflicting files, from a runner's mirror (`merge_check`, stream D); GitHub doesn't list them. */
  private async conflicts(ctx: PullCtx, pull: RawPull): Promise<{ files: string[]; more: number }> {
    try {
      if (!(await this.mirror.available())) return { files: [], more: 0 };
      const request = { op: 'merge_check' as MirrorOp, workspaceId: ctx.mount.workspaceId, repo: ctx.mount.repo, defaultBranch: ctx.mount.defaultBranch, base: pull.baseRefOid, head: pull.headRefOid } as unknown as MirrorRequest;
      const answer = await this.mirror.read<{ clean: boolean; conflicts: string[]; more: boolean }>(request);
      const found = answer?.result?.conflicts ?? [];
      return { files: found.slice(0, 3), more: Math.max(0, found.length - 3) + (answer?.result?.more ? 1 : 0) };
    } catch {
      return { files: [], more: 0 };
    }
  }

  /** How it was merged: GitHub's MergedEvent doesn't say, so Otterflo's record of its own merge, else none. */
  private async mergedWith(view: PullView): Promise<MergeMethod | null> {
    const fake = this.provider as unknown as { merges?: Array<{ repo: string; number: number; method: MergeMethod }> };
    if (this.provider.id === 'fake' && Array.isArray(fake.merges)) {
      return fake.merges.find((merge) => merge.repo.toLowerCase() === view.ctx.mount.repo.toLowerCase() && merge.number === view.ctx.number)?.method ?? null;
    }
    return null;
  }
}

interface GithubCommit {
  sha: string;
  commit: { message: string; author?: { name?: string | null; date?: string | null } | null };
  author?: RawPerson | null;
}

function decisionOf(value: RawPull['reviewDecision']): PullPage['reviewDecision'] {
  return value === 'APPROVED' ? 'approved' : value === 'CHANGES_REQUESTED' ? 'changes_requested' : value === 'REVIEW_REQUIRED' ? 'review_required' : null;
}

function lowerKeys<T>(map: ReadonlyMap<string, T>): Map<string, T> {
  return new Map([...map].map(([key, value]) => [key.toLowerCase(), value]));
}

const ghost = (): PullPerson => ({ login: 'ghost', name: 'Someone', avatarUrl: null, kind: 'person', otterflo: null, agent: null });

const cutSummary = (text: string | null | undefined): string | null => {
  const value = (text ?? '').trim();
  return value ? (value.length > SUMMARY_CHARS ? `${value.slice(0, SUMMARY_CHARS - 1)}…` : value) : null;
};

/** A check run or status as the page shows it. */
export function checkView(context: RawContext): PullCheck {
  if (context.__typename === 'StatusContext') {
    const pending = context.state === 'PENDING' || context.state === 'EXPECTED';
    return {
      id: `status-${context.id}`,
      kind: 'status',
      name: context.context,
      status: pending ? 'in_progress' : 'completed',
      conclusion: pending ? null : context.state === 'SUCCESS' ? 'success' : 'failure',
      required: context.isRequired,
      url: context.targetUrl,
      startedAt: context.createdAt,
      completedAt: pending ? null : context.createdAt,
      durationSeconds: null,
      summary: cutSummary(context.description),
      annotations: null,
      logAvailable: false,
    };
  }
  const status = context.status === 'COMPLETED' ? 'completed' : context.status === 'IN_PROGRESS' ? 'in_progress' : 'queued';
  const conclusion = context.conclusion ? context.conclusion.toLowerCase() : null;
  const errors = context.annotations?.totalCount ?? 0;
  const started = context.startedAt ? Date.parse(context.startedAt) : Number.NaN;
  const ended = context.completedAt ? Date.parse(context.completedAt) : Number.NaN;
  const failed = status === 'completed' && !!conclusion && !['success', 'neutral', 'skipped'].includes(conclusion);
  return {
    id: `run-${context.databaseId}`,
    kind: 'check_run',
    name: context.name,
    status,
    conclusion,
    required: context.isRequired,
    url: context.detailsUrl,
    startedAt: context.startedAt,
    completedAt: context.completedAt,
    durationSeconds: Number.isFinite(started) && Number.isFinite(ended) && ended >= started ? Math.round((ended - started) / 1000) : null,
    summary: cutSummary([context.title, context.summary].filter(Boolean).join('\n')),
    annotations: errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : null,
    logAvailable: failed && context.checkSuite?.app?.slug === 'github-actions',
  };
}

function timelineItem(node: Record<string, any> & { __typename: string }, people: PeopleContext, posted: ReadonlyMap<string, PostedBy>): TimelineItem | null {
  const by = (raw: RawPerson | null | undefined, id?: number | null) => personOf(raw, people, id ? (posted.get(String(id)) ?? null) : null);
  const excerpt = (text: string | null | undefined) => {
    const value = withoutFooter(text ?? '').replace(/\s+/g, ' ').trim();
    return value.length > 140 ? `${value.slice(0, 139)}…` : value;
  };
  // The whole text. Otterflo's line under it goes when the person says the same ("Alex Morgan via Otterflo").
  const whole = (text: string | null | undefined, person: PullPerson | null) => {
    const value = person?.kind === 'agent' || person?.kind === 'via_otterflo' ? withoutFooter(text ?? '') : (text ?? '');
    const cut = cutCodePoints(value, MAX_COMMENT);
    return cut === value ? value : `${cutCodePoints(value, MAX_COMMENT - 1)}…`;
  };
  switch (node.__typename) {
    case 'PullRequestCommit':
      return {
        kind: 'pushed',
        at: node.commit.committedDate,
        by: by(node.commit.author?.user) ?? (node.commit.author?.name ? { login: '', name: node.commit.author.name, avatarUrl: null, kind: 'person', otterflo: null, agent: null } : null),
        detail: { commits: [{ sha: node.commit.oid, subject: node.commit.messageHeadline }] },
      };
    case 'HeadRefForcePushedEvent':
      return { kind: 'force_pushed', at: node.createdAt, by: by(node.actor), detail: null };
    case 'IssueComment': {
      const person = by(node.author, node.databaseId);
      return { kind: 'commented', at: node.createdAt, by: person, detail: { commentId: String(node.databaseId), excerpt: excerpt(node.body), body: whole(node.body, person) } };
    }
    case 'PullRequestReview': {
      const state = reviewState(node.state);
      if (!state) return null;
      const person = by(node.author, node.databaseId);
      return { kind: 'reviewed', at: node.submittedAt ?? node.createdAt, by: person, detail: { state, excerpt: excerpt(node.body), body: whole(node.body, person) } };
    }
    case 'ReviewRequestedEvent': {
      const reviewer = node.requestedReviewer;
      return { kind: 'review_requested', at: node.createdAt, by: by(node.actor), detail: { reviewer: reviewer?.__typename === 'Team' ? (reviewer.name ?? reviewer.slug) : (by(reviewer) ?? null) } };
    }
    case 'ReadyForReviewEvent':
      return { kind: 'ready_for_review', at: node.createdAt, by: by(node.actor), detail: null };
    case 'ConvertToDraftEvent':
      return { kind: 'converted_to_draft', at: node.createdAt, by: by(node.actor), detail: null };
    case 'AutoMergeEnabledEvent':
      return { kind: 'auto_merge_enabled', at: node.createdAt, by: by(node.actor), detail: null };
    case 'MergedEvent':
      return { kind: 'merged', at: node.createdAt, by: by(node.actor), detail: { method: null } };
    case 'ClosedEvent':
      return { kind: 'closed', at: node.createdAt, by: by(node.actor), detail: null };
    case 'ReopenedEvent':
      return { kind: 'reopened', at: node.createdAt, by: by(node.actor), detail: null };
    default:
      return null;
  }
}

