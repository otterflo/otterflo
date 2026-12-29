import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DiffAnchor, FileViewed } from '@otterflo/diff';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import { AppError, conflict, invalid, notFound } from '../../common/lib/errors.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import { checkAsk, conflictsAsk } from '../../github/lib/ask-texts.js';
import { type GithubAction, type GithubActor, withAttribution } from '../../github/lib/github-actor.js';
import { ProviderError } from '../../github/lib/github-provider.js';
import { type AskInput, type AskResult, ConversationAskService } from '../../github/services/conversation-ask.service.js';
import { GithubBranchesService } from '../../github/services/github-branches.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { FileWords } from '../lib/file-words.js';
import { githubPulls } from '../lib/github-pulls.js';
import {
  DISABLE_AUTO_MERGE,
  ENABLE_AUTO_MERGE,
  MARK_FILE_AS_VIEWED,
  RESOLVE_REVIEW_THREAD,
  UNMARK_FILE_AS_VIEWED,
  UNRESOLVE_REVIEW_THREAD,
  UPDATE_PULL_REQUEST_BRANCH,
} from '../lib/graphql-operations.js';
import { allowedMethods, checkFailed, METHOD_WORDS } from '../lib/merge-box.js';
import { anchorInDiff, blobOf, diffFiles } from '../lib/patches.js';
import type { PullPart } from '../lib/pull-parts.js';
import type { MergeBox, MergeMethod, PullComment, PullPage, Reviewer, ReviewDraft, ReviewThread } from '../lib/pull-types.js';
import { anchorFields, MAX_DRAFTS, reviewComment, validAnchor } from '../lib/review-drafts.js';
import { PULL_ACTORS, PULL_VIEWS, type PullActors, type PullViews } from '../lib/seams.js';
import { PullEventsService } from './pull-events.service.js';
import { PullGithubService, type RefusalContext } from './pull-github.service.js';
import { type LinkedConversation, PullRecordsService, sha256 } from './pull-records.service.js';
import { PullReadsService, type PullView } from './pull-reads.service.js';

/** A full commit id, as GitHub writes it. */
const SHA = /^[0-9a-f]{40}$/;

/** How long the last Rewrite with AI is remembered, so saving its text says "Rewritten with AI" and keeps what it said of each file. */
const REWRITE_KEEP_SECONDS = 60 * 60;

export const rewriteKey = (userId: string, mountId: string, number: number) => `otterflo:github:pull-rewrite:${userId}:${mountId}:${number}`;

/**
 * The pull request page's writes (contracts/pull-request-review.md, "Comments and threads",
 * "Reviews", "Files viewed", "Reviewers", "Title, description", "Merging", "Asking Otterflo"): each
 * asks `actorFor` first, goes to GitHub as the person or through the App, keeps Otterflo's record
 * of who pressed it, drops what is kept of the pull request, and tells the page which parts changed.
 */
@Injectable()
export class PullWritesService {
  private readonly logger = new Logger(PullWritesService.name);
  private readonly sealer: Sealer;

  constructor(
    private readonly github: PullGithubService,
    private readonly reads: PullReadsService,
    private readonly records: PullRecordsService,
    private readonly events: PullEventsService,
    private readonly branches: GithubBranchesService,
    private readonly ask: ConversationAskService,
    private readonly redis: RedisService,
    @Inject(PULL_ACTORS) private readonly actors: PullActors,
    @Inject(PULL_VIEWS) private readonly views: PullViews,
    keyring: Keyring,
  ) {
    this.sealer = keyring.sealer('secret-value');
  }

  // --- comments and threads ------------------------------------------------------------------------

  async comment(actor: Actor, mountId: string, number: number, input: { body: string; anchor?: DiffAnchor; commitId?: string; prefer?: 'app' }): Promise<{ comment: PullComment; thread: ReviewThread | null }> {
    const view = await this.reads.view(actor, mountId, number);
    const body = text(input.body);
    if (input.anchor) {
      if (!validAnchor(input.anchor)) throw invalid('Name a line of a changed file: path, side and line.');
      const commitId = input.commitId ?? view.pull.headRefOid;
      if (!SHA.test(commitId)) throw invalid('commitId is the head commit you saw, 40 hex digits.');
      const as = await this.actorFor(actor, view, 'line_comment', input.prefer);
      let answer: { id: number; node_id?: string };
      try {
        answer = await this.github.call(view.ctx, as, githubPulls.lineComment(view.ctx.mount.repo, number, { body: withAttribution(body, as), commit_id: commitId, ...anchorFields(input.anchor) }), this.refusing(actor, view, 'line_comment'));
      } catch (error) {
        if (error instanceof ProviderError && error.status === 422) throw invalid("That line isn't in this pull request's changes any more. Comment on a line that is.");
        throw error;
      }
      await this.record(view, as, actor, answer, 'line_comment');
      await this.dropDraftsAt(actor.userId, mountId, number, input.anchor);
      await this.changed(view, ['threads', 'timeline']);
      const threads = await this.reads.threads(actor, mountId, number);
      const thread = threads.threads.find((one) => one.comments.some((comment) => comment.id === String(answer.id))) ?? null;
      const comment = thread?.comments.find((one) => one.id === String(answer.id));
      return { comment: comment ?? this.bare(answer, body, actor), thread };
    }
    const as = await this.actorFor(actor, view, 'comment', input.prefer);
    const answer = await this.github.call<{ id: number; node_id?: string; html_url?: string; created_at?: string }>(view.ctx, as, githubPulls.issueComment(view.ctx.mount.repo, number, withAttribution(body, as)), this.refusing(actor, view, 'comment'));
    await this.record(view, as, actor, answer, 'comment');
    await this.changed(view, ['timeline']);
    return { comment: this.bare(answer, body, actor, as), thread: null };
  }

  async reply(actor: Actor, mountId: string, number: number, threadId: string, input: { body: string; prefer?: 'app' }): Promise<{ comment: PullComment }> {
    const view = await this.reads.view(actor, mountId, number);
    const thread = await this.threadOf(view, threadId);
    const first = thread.comments.nodes[0];
    if (!first) throw notFound('Thread not found.');
    const as = await this.actorFor(actor, view, 'reply', input.prefer);
    const body = text(input.body);
    const answer = await this.github.call<{ id: number; node_id?: string }>(view.ctx, as, githubPulls.reply(view.ctx.mount.repo, number, String(first.databaseId), withAttribution(body, as)), this.refusing(actor, view, 'reply'));
    await this.record(view, as, actor, answer, 'reply');
    await this.changed(view, ['threads', 'timeline']);
    const threads = await this.reads.threads(actor, mountId, number);
    const comment = threads.threads.flatMap((one) => one.comments).find((one) => one.id === String(answer.id));
    return { comment: comment ?? this.bare(answer, body, actor, as) };
  }

  async resolve(actor: Actor, mountId: string, number: number, threadId: string, input: { resolved: boolean; prefer?: 'app' }): Promise<{ thread: ReviewThread }> {
    const view = await this.reads.view(actor, mountId, number);
    await this.threadOf(view, threadId);
    const as = await this.actorFor(actor, view, 'resolve', input.prefer);
    await this.github.graphql(view.ctx, as, input.resolved ? RESOLVE_REVIEW_THREAD : UNRESOLVE_REVIEW_THREAD, { threadId }, this.refusing(actor, view, 'resolve'));
    await this.changed(view, ['threads']);
    const threads = await this.reads.threads(actor, mountId, number);
    const thread = threads.threads.find((one) => one.id === threadId);
    if (!thread) throw notFound('Thread not found.');
    return { thread };
  }

  // --- drafts --------------------------------------------------------------------------------------

  async saveDraft(actor: Actor, mountId: string, number: number, draftId: string, input: { anchor: DiffAnchor; commitId: string; body: string }): Promise<ReviewDraft> {
    if (!isUuid(draftId)) throw notFound('Draft not found.');
    if (!validAnchor(input.anchor)) throw invalid('Name a line of a changed file: path, side and line.');
    if (!SHA.test(input.commitId)) throw invalid('commitId is the head commit you saw, 40 hex digits.');
    if (input.body.length > 60_000) throw invalid('A comment is at most 60,000 characters.');
    await this.reads.view(actor, mountId, number);
    const existing = await this.records.findDraft(draftId);
    if (existing && (existing.userId !== actor.userId || existing.mountId !== mountId || existing.prNumber !== number)) throw notFound('Draft not found.');
    if (!existing && (await this.records.draftCount(actor.userId, mountId, number)) >= MAX_DRAFTS) {
      throw invalid(`You have ${MAX_DRAFTS} draft comments on this pull request. Post or delete some first.`);
    }
    return this.records.saveDraft({ id: draftId, userId: actor.userId, mountId, number, anchor: input.anchor, commitId: input.commitId, body: input.body });
  }

  async deleteDraft(actor: Actor, mountId: string, number: number, draftId: string): Promise<void> {
    if (!isUuid(draftId)) throw notFound('Draft not found.');
    await this.github.open(actor, mountId, number);
    const existing = await this.records.findDraft(draftId);
    if (!existing || existing.userId !== actor.userId || existing.mountId !== mountId || existing.prNumber !== number) throw notFound('Draft not found.');
    await this.records.deleteDrafts([draftId]);
  }

  // --- reviews -------------------------------------------------------------------------------------

  async review(actor: Actor, mountId: string, number: number, input: { event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'; body?: string; commitId: string; prefer?: 'app' }): Promise<{ review: { id: string; state: string; url: string | null } }> {
    if (!SHA.test(input.commitId)) throw invalid('commitId is the head commit you saw, 40 hex digits.');
    const view = await this.reads.view(actor, mountId, number);
    const action: GithubAction = input.event === 'APPROVE' ? 'approve' : input.event === 'REQUEST_CHANGES' ? 'request_changes' : 'review_comment';
    const drafts = await this.records.draftRows(actor.userId, mountId, number);
    const body = (input.body ?? '').trim();
    if (body.length > 60_000) throw invalid('A review is at most 60,000 characters.');
    if (input.event !== 'APPROVE' && !body && !drafts.some((draft) => draft.body.trim())) {
      throw invalid(input.event === 'COMMENT' ? 'Write a summary or a line comment to comment.' : 'Say what needs to change: a summary or a line comment.');
    }
    const as = await this.actorFor(actor, view, action, input.prefer);
    if (as.kind === 'person' && input.event !== 'COMMENT' && view.pull.author?.login?.toLowerCase() === as.login.toLowerCase()) {
      throw invalid("You can't approve your own pull request.");
    }
    const comments = drafts.filter((draft) => draft.body.trim()).map((draft) => { const comment = reviewComment(draft, null); return { ...comment, body: withAttribution(comment.body, as) } as Record<string, unknown>; });
    let answer: { id: number; node_id?: string; state?: string; html_url?: string };
    try {
      answer = await this.github.call(view.ctx, as, githubPulls.review(view.ctx.mount.repo, number, { commit_id: input.commitId, body: body ? withAttribution(body, as) : body, event: input.event, comments }), this.refusing(actor, view, action));
    } catch (error) {
      if (error instanceof ProviderError && error.status === 422) {
        if (/own pull request/i.test(error.message)) throw invalid("You can't approve your own pull request.");
        if (comments.length) throw await this.draftOutdated(actor, view, drafts);
        throw invalid(`GitHub refused the review: ${error.message.replace(/^GitHub answered \d+: /, '')}`);
      }
      throw error;
    }
    await this.record(view, as, actor, answer, 'review');
    await this.records.deleteDrafts(drafts.map((draft) => draft.id));
    await this.changed(view, ['reviews', 'threads', 'timeline', 'merge']);
    return { review: { id: String(answer.id), state: (answer.state ?? input.event).toLowerCase(), url: answer.html_url ?? null } };
  }

  /** `409 draft_outdated`: the drafts whose lines aren't in the diff now (all of them when none can be told apart). */
  private async draftOutdated(actor: Actor, view: PullView, drafts: ReadonlyArray<{ id: string; anchor: DiffAnchor }>): Promise<AppError> {
    let ids = drafts.map((draft) => draft.id);
    try {
      const files = diffFiles(await this.reads.rawFiles(view.ctx));
      const gone = drafts.filter((draft) => !anchorInDiff(files, draft.anchor)).map((draft) => draft.id);
      if (gone.length) ids = gone;
    } catch {
      // GitHub didn't list the files: every draft is named.
    }
    return new AppError('draft_outdated', "A draft comment's line changed. Move it or delete it, then submit again.", 409, { draftIds: ids });
  }

  // --- files viewed --------------------------------------------------------------------------------

  async viewed(actor: Actor, mountId: string, number: number, input: { path: string; viewed: boolean; blobSha: string | null }): Promise<{ path: string; viewed: FileViewed }> {
    const view = await this.reads.view(actor, mountId, number);
    let blob = input.blobSha ?? '';
    if (!blob) {
      const file = (await this.reads.files(actor, mountId, number, input.path)).files[0];
      blob = file ? (blobOf(file) ?? '') : '';
    }
    const mark = await this.views.mark({ userId: actor.userId, mountId, branch: view.pull.headRefName, path: input.path, blobSha: blob, viewed: input.viewed });
    const as = await this.actorFor(actor, view, 'mark_viewed').catch(() => null);
    if (as?.kind === 'person') {
      await this.github
        .graphql(view.ctx, as, input.viewed ? MARK_FILE_AS_VIEWED : UNMARK_FILE_AS_VIEWED, { pullRequestId: view.pull.id, path: input.path })
        .catch((error: unknown) => this.logger.warn(`Viewed on GitHub for ${view.ctx.mount.repo}#${number}: ${error instanceof Error ? error.message : String(error)}`));
    }
    return { path: input.path, viewed: mark };
  }

  // --- reviewers -----------------------------------------------------------------------------------

  async requestReviewers(actor: Actor, mountId: string, number: number, input: { logins: string[]; prefer?: 'app' }): Promise<{ reviewers: Reviewer[] }> {
    const view = await this.reads.view(actor, mountId, number);
    const logins = [...new Set(input.logins.map((login) => login.trim()).filter(Boolean))];
    if (!logins.length || logins.length > 15 || logins.some((login) => !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login))) throw invalid('Ask 1 to 15 people, by their GitHub logins.');
    const author = view.pull.author?.login ?? '';
    const as = await this.actorFor(actor, view, 'request_reviewers', input.prefer);
    try {
      await this.github.call(view.ctx, as, githubPulls.requestReviewers(view.ctx.mount.repo, number, logins), this.refusing(actor, view, 'request_reviewers'));
    } catch (error) {
      if (error instanceof ProviderError && error.status === 422) {
        if (logins.some((login) => login.toLowerCase() === author.toLowerCase()) || /author/i.test(error.message)) {
          const name = view.people.members.get(author.toLowerCase())?.name ?? author;
          throw invalid(`${name} opened this pull request, so they can't review it.`);
        }
        throw invalid(`GitHub couldn't ask them: ${error.message.replace(/^GitHub answered \d+: /, '')}`);
      }
      throw error;
    }
    await this.changed(view, ['reviews', 'timeline']);
    return { reviewers: (await this.reads.page(actor, mountId, number)).reviewers };
  }

  async removeReviewer(actor: Actor, mountId: string, number: number, login: string, prefer?: 'app'): Promise<{ reviewers: Reviewer[] }> {
    const view = await this.reads.view(actor, mountId, number);
    const as = await this.actorFor(actor, view, 'request_reviewers', prefer);
    await this.github.call(view.ctx, as, githubPulls.removeReviewers(view.ctx.mount.repo, number, [login]), this.refusing(actor, view, 'request_reviewers'));
    await this.changed(view, ['reviews']);
    return { reviewers: (await this.reads.page(actor, mountId, number)).reviewers };
  }

  // --- title, description, close and reopen --------------------------------------------------------

  async update(actor: Actor, mountId: string, number: number, input: { title?: string; body?: string; state?: 'open' | 'closed'; prefer?: 'app' }): Promise<PullPage> {
    const view = await this.reads.view(actor, mountId, number);
    const patch: { title?: string; body?: string; state?: 'open' | 'closed' } = {};
    if (input.title !== undefined) {
      const title = input.title.replace(/\s+/g, ' ').trim();
      if (!title || title.length > 256) throw invalid('A title is 1 to 256 characters.');
      patch.title = title;
    }
    if (input.body !== undefined) {
      if (input.body.length > 60_000) throw invalid('A description is at most 60,000 characters.');
      patch.body = input.body;
    }
    if (input.state !== undefined) {
      if (view.pull.state === 'MERGED') throw conflict('This pull request is merged.');
      patch.state = input.state;
    }
    if (!Object.keys(patch).length) throw invalid('Send a title, a body or a state.');
    let as: GithubActor | null = null;
    if (patch.title !== undefined || patch.body !== undefined) as = await this.actorFor(actor, view, 'edit', input.prefer);
    if (patch.state !== undefined) as = await this.actorFor(actor, view, 'close', input.prefer);
    await this.github.call(view.ctx, as!, githubPulls.update(view.ctx.mount.repo, number, patch), this.refusing(actor, view, patch.state !== undefined ? 'close' : 'edit'));
    let files: FileWords[] = [];
    if (patch.body !== undefined) {
      const rewritten = await this.rewrittenAs(actor.userId, mountId, number, patch.body);
      files = rewritten ?? [];
      await this.records.setBodyBy({ mountId, number, source: rewritten ? 'ai' : 'person', userId: actor.userId, runId: null, body: patch.body, files });
    }
    if (patch.state === 'closed') await this.records.dropDrafts(mountId, number);
    await this.changed(view, files.length ? ['header', 'files', 'timeline', 'merge'] : ['header', 'timeline', 'merge']);
    return this.reads.page(actor, mountId, number);
  }

  /** Remembers a rewrite for an hour, for when its text is saved: the text's hash, and what it said of each file. */
  async rememberRewrite(userId: string, mountId: string, number: number, body: string, files: FileWords[]): Promise<void> {
    const key = rewriteKey(userId, mountId, number);
    const value = files.length ? `${sha256(body)} ${this.sealer.seal(JSON.stringify(files), key)}` : sha256(body);
    await this.redis.client.set(key, value, 'EX', REWRITE_KEEP_SECONDS).catch(() => undefined);
  }

  /** What the person's last rewrite said of each file, when `body` is its text; else null. */
  private async rewrittenAs(userId: string, mountId: string, number: number, body: string): Promise<FileWords[] | null> {
    const key = rewriteKey(userId, mountId, number);
    const [hash, sealed] = (await this.redis.client.get(key).catch(() => null))?.split(' ') ?? [];
    if (hash !== sha256(body)) return null;
    try {
      return sealed ? (JSON.parse(this.sealer.openText(sealed, key)) as FileWords[]) : [];
    } catch {
      return [];
    }
  }

  // --- merging -------------------------------------------------------------------------------------

  async merge(actor: Actor, mountId: string, number: number, input: { method: MergeMethod; sha: string; commitTitle?: string; commitMessage?: string; prefer?: 'app' }): Promise<{ merged: true; sha: string }> {
    if (!SHA.test(input.sha)) throw invalid('sha is the head commit you saw, 40 hex digits.');
    const view = await this.reads.view(actor, mountId, number, true);
    if (!allowedMethods(view.repo).includes(input.method)) throw methodNotAllowed(view.ctx.mount.repo, input.method);
    if (view.pull.state !== 'OPEN') throw new AppError('not_mergeable', view.pull.state === 'MERGED' ? 'This pull request is merged already.' : 'This pull request is closed.', 409);
    const as = await this.actorFor(actor, view, 'merge', input.prefer);
    this.noForkThroughApp(view, as);
    if (view.pull.headRefOid !== input.sha) throw headMoved();
    let answer: { sha: string };
    try {
      answer = await this.github.call(view.ctx, as, githubPulls.merge(view.ctx.mount.repo, number, {
        sha: input.sha,
        merge_method: input.method,
        ...(input.commitTitle ? { commit_title: input.commitTitle.slice(0, 256) } : {}),
        ...(input.commitMessage ? { commit_message: input.commitMessage.slice(0, 60_000) } : {}),
      }), this.refusing(actor, view, 'merge'));
    } catch (error) {
      if (error instanceof ProviderError && error.status === 409) throw headMoved();
      if (error instanceof ProviderError && error.status === 405) {
        if (/not allowed/i.test(error.message)) throw methodNotAllowed(view.ctx.mount.repo, input.method);
        throw new AppError('not_mergeable', await this.boxWords(actor, mountId, number), 409);
      }
      throw error;
    }
    await this.branches.pullMerged(mountId, number, input.sha);
    await this.records.dropDrafts(mountId, number);
    await this.changed(view, ['header', 'timeline', 'merge', 'reviews']);
    return { merged: true, sha: answer.sha };
  }

  async autoMergeOn(actor: Actor, mountId: string, number: number, input: { method: MergeMethod; sha: string; prefer?: 'app' }): Promise<{ autoMerge: MergeBox['autoMerge'] }> {
    if (!SHA.test(input.sha)) throw invalid('sha is the head commit you saw, 40 hex digits.');
    const view = await this.reads.view(actor, mountId, number, true);
    if (!view.repo.autoMergeAllowed) throw autoMergeOff(view.ctx.mount.repo);
    if (!allowedMethods(view.repo).includes(input.method)) throw methodNotAllowed(view.ctx.mount.repo, input.method);
    const as = await this.actorFor(actor, view, 'auto_merge', input.prefer);
    this.noForkThroughApp(view, as);
    if (view.pull.headRefOid !== input.sha) throw headMoved();
    try {
      await this.github.graphql(view.ctx, as, ENABLE_AUTO_MERGE, { pullRequestId: view.pull.id, mergeMethod: input.method.toUpperCase(), expectedHeadOid: input.sha }, this.refusing(actor, view, 'auto_merge'));
    } catch (error) {
      throw autoMergeRefusal(error, view.ctx.mount.repo);
    }
    await this.changed(view, ['merge', 'timeline']);
    return { autoMerge: (await this.reads.page(actor, mountId, number)).merge.autoMerge };
  }

  async autoMergeOff(actor: Actor, mountId: string, number: number, prefer?: 'app'): Promise<{ autoMerge: MergeBox['autoMerge'] }> {
    const view = await this.reads.view(actor, mountId, number, true);
    const as = await this.actorFor(actor, view, 'auto_merge', prefer);
    this.noForkThroughApp(view, as);
    try {
      await this.github.graphql(view.ctx, as, DISABLE_AUTO_MERGE, { pullRequestId: view.pull.id }, this.refusing(actor, view, 'auto_merge'));
    } catch (error) {
      throw autoMergeRefusal(error, view.ctx.mount.repo);
    }
    await this.changed(view, ['merge', 'timeline']);
    return { autoMerge: (await this.reads.page(actor, mountId, number)).merge.autoMerge };
  }

  async updateBranch(actor: Actor, mountId: string, number: number, input: { sha: string; method?: 'merge' | 'rebase'; prefer?: 'app' }): Promise<void> {
    if (!SHA.test(input.sha)) throw invalid('sha is the head commit you saw, 40 hex digits.');
    const view = await this.reads.view(actor, mountId, number, true);
    if (view.pull.state !== 'OPEN') throw new AppError('not_mergeable', 'This pull request is closed.', 409);
    const as = await this.actorFor(actor, view, 'update_branch', input.prefer);
    this.noForkThroughApp(view, as);
    if (view.pull.headRefOid !== input.sha) throw headMoved();
    await this.updateBranchAs(view, as, input.sha, input.method ?? 'merge', this.refusing(actor, view, 'update_branch'));
  }

  /** `UpdatePullRequestBranch` as `as`: shared with the agent tool. */
  async updateBranchAs(view: PullView, as: GithubActor, sha: string, method: 'merge' | 'rebase', context?: RefusalContext): Promise<void> {
    try {
      await this.github.graphql(view.ctx, as, UPDATE_PULL_REQUEST_BRANCH, { pullRequestId: view.pull.id, expectedHeadOid: sha, updateMethod: method.toUpperCase() }, context);
    } catch (error) {
      if (error instanceof ProviderError && /head|oid/i.test(error.message) && error.status === 422) throw headMoved();
      if (error instanceof ProviderError && /no new commits/i.test(error.message)) throw new AppError('not_mergeable', `${view.pull.headRefName} is up to date with ${view.pull.baseRefName}.`, 409);
      throw error;
    }
    await this.changed(view, ['header', 'files', 'timeline', 'merge', 'checks']);
  }

  // --- asking Otterflo -----------------------------------------------------------------------------

  async fix(actor: Actor, mountId: string, number: number, input: { kind: 'conflicts' | 'check'; check?: string }): Promise<AskResult> {
    const view = await this.reads.view(actor, mountId, number, true);
    const conversation = view.conversation;
    if (!conversation) throw new AppError('no_conversation', 'No Otterflo conversation is linked to this pull request, so there is no one to ask.', 409);
    if (view.pull.isCrossRepository) throw new AppError('fork', "This pull request comes from a fork, so Otterflo can't push to it.", 409);
    if (view.pull.state !== 'OPEN') throw invalid('This pull request is closed.');
    // With an API key the ask is the key's: its run starts as one of a message sent with it.
    const person = { userId: actor.userId, name: displayName(actor), apiKey: actor.apiKey };
    const { repo } = view.ctx.mount;
    const branch = view.pull.headRefName;
    const base = view.pull.baseRefName;
    if (input.kind === 'conflicts') {
      const page = await this.reads.page(actor, mountId, number);
      const files = page.merge.conflicts?.files ?? [];
      return this.asked(conversation, { branchId: conversation.branchId, person, kind: 'pull_conflicts', text: conflictsAsk(base, branch, files), data: { repo, pullRequest: number, branch, baseBranch: base, conflicts: page.merge.conflicts, baseCommits: page.merge.baseCommits } });
    }
    const name = input.check?.trim();
    if (!name) throw invalid('Name the failed check to fix.');
    const check = (await this.reads.checksOf(view)).find((one) => one.name === name);
    if (!check || !checkFailed(check)) throw invalid(`"${name}" didn't fail on #${number}'s head.`);
    let log: { tail: string; truncated: boolean } | null = null;
    if (check.logAvailable) {
      const read = await this.reads.checkLog(actor, mountId, number, check.id).catch(() => null);
      if (read) log = { tail: read.lines.join('\n'), truncated: read.truncated };
    }
    return this.asked(conversation, {
      branchId: conversation.branchId,
      person,
      kind: 'check_failed',
      text: checkAsk(name, number),
      data: { repo, pullRequest: number, branch, check: { name: check.name, conclusion: check.conclusion, url: check.url, summary: check.summary }, ...(log ? { log } : {}) },
      fixesCheck: { mountId, repo, branch, pullRequest: number, headSha: view.pull.headRefOid, check: { name: check.name, conclusion: check.conclusion ?? 'failure', url: check.url } },
    });
  }

  /** Asks in the conversation. An owner or admin may ask in one they can't open: the answer doesn't say which. */
  private async asked(conversation: LinkedConversation, input: AskInput): Promise<AskResult> {
    const { runId, delivered, ...where } = await this.ask.ask(input);
    return { runId, delivered, ...(conversation.readable ? where : {}) };
  }

  // --- helpers -------------------------------------------------------------------------------------

  /** Who a person's write acts as (stream A's `actorFor`). */
  actorFor(actor: Actor, view: PullView, action: GithubAction, prefer?: 'app'): Promise<GithubActor> {
    return this.actors.actorFor({
      user: { userId: actor.userId, name: displayName(actor) },
      workspaceId: view.ctx.mount.workspaceId,
      action,
      conversationPersonId: view.conversation?.personId ?? null,
      ...(prefer ? { prefer } : {}),
    });
  }

  /** The App never merges or updates a fork's pull request. */
  private noForkThroughApp(view: PullView, as: GithubActor): void {
    if (as.kind === 'app' && view.pull.isCrossRepository) {
      throw new AppError('fork', "This pull request comes from a fork, so Otterflo's app doesn't merge it. Connect GitHub to merge it as yourself.", 409);
    }
  }

  /** How a person's refusal is worded, and whether the App could do it for them (`details.appAllowed`). */
  private refusing(actor: Actor, view: PullView, action: GithubAction): RefusalContext {
    return {
      action,
      appAllowed: async () =>
        (
          await this.actors.canAct({
            user: { userId: actor.userId, name: displayName(actor) },
            workspaceId: view.ctx.mount.workspaceId,
            action,
            conversationPersonId: view.conversation?.personId ?? null,
            prefer: 'app',
          })
        ).allowed,
    };
  }

  private async record(view: PullView, as: GithubActor, actor: Actor, answer: { id: number | string; node_id?: string }, kind: 'comment' | 'line_comment' | 'reply' | 'review'): Promise<void> {
    if (as.kind === 'none') return;
    await this.records
      .recordPosted({
        workspaceId: view.ctx.mount.workspaceId,
        mountId: view.ctx.mount.id,
        repo: view.ctx.mount.repo,
        number: view.ctx.number,
        githubId: answer.id,
        nodeId: answer.node_id ?? null,
        kind,
        userId: actor.userId,
        runId: null,
        actedAs: as.kind,
      })
      .catch((error: unknown) => this.logger.warn(`A posted comment wasn't recorded: ${error instanceof Error ? error.message : String(error)}`));
  }

  /** The viewer's drafts on the same line are what they just posted. */
  private async dropDraftsAt(userId: string, mountId: string, number: number, anchor: DiffAnchor): Promise<void> {
    const drafts = await this.records.draftRows(userId, mountId, number);
    await this.records.deleteDrafts(drafts.filter((draft) => draft.anchor.path === anchor.path && draft.anchor.line === anchor.line && draft.anchor.side === anchor.side).map((draft) => draft.id));
  }

  private async threadOf(view: PullView, threadId: string) {
    const threads = await this.reads.rawThreads(view.ctx);
    const thread = threads.find((one) => one.id === threadId);
    if (!thread) throw notFound('Thread not found.');
    return thread;
  }

  private bare(answer: { id: number | string; node_id?: string; html_url?: string; created_at?: string }, body: string, actor: Actor, as?: GithubActor): PullComment {
    const now = answer.created_at ?? new Date().toISOString();
    return {
      id: String(answer.id),
      nodeId: answer.node_id ?? '',
      author:
        as?.kind === 'person'
          ? { login: as.login, name: displayName(actor), avatarUrl: null, kind: 'person', otterflo: { userId: actor.userId, name: displayName(actor) }, agent: null }
          : { login: '', name: `${displayName(actor)} via Otterflo`, avatarUrl: null, kind: 'via_otterflo', otterflo: { userId: actor.userId, name: displayName(actor) }, agent: null },
      body,
      createdAt: now,
      updatedAt: now,
      url: answer.html_url ?? null,
      review: null,
    };
  }

  private async boxWords(actor: Actor, mountId: string, number: number): Promise<string> {
    const page = await this.reads.page(actor, mountId, number).catch(() => null);
    return page ? [page.merge.title, page.merge.message].filter(Boolean).join(': ') : "GitHub can't merge it now.";
  }

  private async changed(view: PullView, parts: readonly PullPart[]): Promise<void> {
    await this.events.changed({ workspaceId: view.ctx.mount.workspaceId, mountId: view.ctx.mount.id, repo: view.ctx.mount.repo, number: view.ctx.number, parts });
  }
}

const text = (body: string) => {
  const value = body.trim();
  if (!value || value.length > 60_000) throw invalid('A comment is 1 to 60,000 characters.');
  return value;
};

const headMoved = () => new AppError('head_moved', 'New commits came in since you looked. Review them, then merge.', 409);

const methodNotAllowed = (repo: string, method: MergeMethod) => new AppError('method_not_allowed', `${repo} doesn't allow "${METHOD_WORDS[method]}".`, 400);

const autoMergeOff = (repo: string) => new AppError('auto_merge_off', `${repo} doesn't allow auto-merge. An admin can turn it on in the repo's settings on GitHub.`, 409);

function autoMergeRefusal(error: unknown, repo: string): unknown {
  if (error instanceof ProviderError && error.status === 422) {
    if (/not allowed/i.test(error.message)) return autoMergeOff(repo);
    if (/clean status/i.test(error.message)) return new AppError('nothing_to_wait_for', 'Nothing is left to wait for. Merge it now.', 409);
    if (/head|oid/i.test(error.message)) return headMoved();
  }
  return error;
}
