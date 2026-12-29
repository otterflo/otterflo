import type { IncomingHttpHeaders } from 'node:http';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import { AppError, unauthorized, unavailable } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { RoutineGithubService } from '../../routines/services/routine-github.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { WebhookResultDto } from '../dto/github.dto.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { chatPrefixFromBranch, taskIdFromBranch } from '../lib/branch-names.js';
import { cutBody } from '../lib/watch.js';
import { GithubBranchesService } from './github-branches.service.js';
import { GithubConflictsService } from './github-conflicts.service.js';
import { GithubRunsService } from './github-runs.service.js';
import { GithubWatchService } from './github-watch.service.js';
import { GITHUB_PROVIDER, type GithubProvider, type WebhookDelivery } from '../lib/github-provider.js';
import { FAILED_CONCLUSIONS, GITHUB_AGENT, GITHUB_LIMITS, type GithubFiring } from '../lib/github-types.js';
import type { MountEntry } from '../lib/mount-entries.js';
import { GithubInstallationsService } from './github-installations.service.js';
import { RepoMirrorClient } from './repo-mirror.client.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { RepoInfoService } from './repo-info.service.js';
import { mergeParts, partsOf } from '../../pull-requests/lib/pull-parts.js';
import { type PullSignal, pullSignals } from '../../pull-requests/lib/pull-signals.js';
import { MERGE_READS_PER_PUSH, mergeShaOf } from './merge-states.service.js';

type Json = Record<string, any>;

const deliveryKey = (id: string) => `otterflo:github:delivery:${id}`;

/**
 * The events Otterflo handles (contracts/github.md, "Webhooks"). An App gets every event its
 * permissions allow once they are ticked (`workflow_job`, `create`, `deployment_status`, …): any
 * other is answered `ignored` at once, before the delivery is remembered or read.
 */
export const HANDLED_EVENTS: ReadonlySet<string> = new Set([
  'pull_request',
  'pull_request_review',
  'pull_request_review_comment',
  'pull_request_review_thread',
  'issue_comment',
  'check_suite',
  'check_run',
  'status',
  'push',
  'issues',
  'installation',
  'installation_repositories',
  'installation_target',
  // A person took back their authorization of the App on GitHub (contracts/github-accounts.md, "Disconnect, revoke").
  'github_app_authorization',
]);

/** A pull request as webhooks name it. */
interface PullRef {
  number: number;
  url: string | null;
  branch: string | null;
}

/**
 * GitHub's webhooks (contracts/github.md, "Webhooks"), through the provider that vouches for them:
 * pull requests linked to tasks and chats, merges that move tasks to Done, comments and failed
 * checks that fire routines' GitHub triggers, and failed checks, others' reviews, review comments
 * and conflicts that wake a watched pull request's conversation ("Watching a pull request").
 */
@Injectable()
export class GithubWebhooksService {
  private readonly logger = new Logger(GithubWebhooksService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
    private readonly mounts: RepoMountsService,
    private readonly tasks: TasksService,
    private readonly routines: RoutineGithubService,
    private readonly redis: RedisService,
    private readonly mirror: RepoMirrorClient,
    private readonly info: RepoInfoService,
    private readonly watch: GithubWatchService,
    private readonly conversationBranches: GithubBranchesService,
    private readonly githubRuns: GithubRunsService,
    private readonly conflicts: GithubConflictsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async receive(headers: IncomingHttpHeaders, body: Buffer): Promise<WebhookResultDto> {
    if (!(await this.provider.isConfigured())) throw unavailable("GitHub isn't set up on this server.");
    const delivery = this.provider.readWebhook(headers, body);
    if (!delivery) throw unauthorized('The webhook is not signed with this server\'s secret.');
    // Events Otterflo doesn't handle: answered at once, never remembered.
    if (!HANDLED_EVENTS.has(delivery.event)) return { status: 'ignored' };
    let fresh: string | null;
    try {
      fresh = await this.redis.client.set(deliveryKey(delivery.deliveryId), '1', 'EX', GITHUB_LIMITS.deliverySeconds, 'NX');
    } catch {
      throw unavailable("Redis can't be reached, so a repeated delivery can't be ruled out. GitHub can deliver it again.");
    }
    if (!fresh) return { status: 'duplicate' };
    try {
      return { status: (await this.handle(delivery)) ? 'handled' : 'ignored' };
    } catch (error) {
      // Let GitHub deliver it again: forget the delivery when it could not be handled.
      await this.redis.client.del(deliveryKey(delivery.deliveryId)).catch(() => undefined);
      throw error;
    }
  }

  /** True when the event touched something Otterflo knows. */
  async handle(delivery: WebhookDelivery): Promise<boolean> {
    const payload = delivery.payload as Json;
    // No installation in it: handed to people's GitHub accounts before any installation lookup.
    if (delivery.event === 'github_app_authorization') return this.authorizationRevoked(payload);
    const installationId = payload.installation?.id !== undefined ? String(payload.installation.id) : null;
    if (!installationId) return false;
    if (!HANDLED_EVENTS.has(delivery.event)) return false;
    if (delivery.event === 'installation') return this.installations.installationEvent(String(payload.action ?? ''), installationId);
    // Repos taken from the App, or given back (contracts/github.md, "Repos removed from the App").
    if (delivery.event === 'installation_repositories') return this.installations.repositoriesEvent(installationId, payload);
    const installation = await this.installations.byInstallationId(installationId);
    if (!installation) return false;
    const fullName = typeof payload.repository?.full_name === 'string' ? (payload.repository.full_name as string) : null;
    if (!fullName) return false;
    const mount = (await this.mounts.forWorkspace(installation.workspaceId)).find(
      (entry) => entry.repo.toLowerCase() === fullName.toLowerCase() && entry.installationId === installationId,
    );
    if (!mount) return false;
    // The pull request page reads again what changed (contracts/pull-request-review.md, "Webhooks").
    await this.signalPulls(mount, delivery.event, payload).catch((error: unknown) => this.logger.warn(`Pull request page signal: ${String(error)}`));
    if (delivery.event === 'pull_request_review_thread') return true;
    switch (delivery.event) {
      case 'pull_request':
        return this.pullRequest(mount, payload);
      case 'issue_comment':
        return this.comment(mount, payload);
      case 'pull_request_review':
        return this.review(mount, payload);
      case 'pull_request_review_comment':
        return this.reviewComment(mount, payload);
      case 'check_suite':
        return this.checkFailed(mount, payload.action, payload.check_suite, payload.check_suite?.app?.name ?? 'Checks');
      case 'check_run':
        return this.checkFailed(mount, payload.action, payload.check_run, payload.check_run?.name ?? 'Check');
      case 'status':
        return this.status(mount, payload);
      case 'push':
        return this.push(mount, payload);
      default:
        return false;
    }
  }

  // --- pull requests ---------------------------------------------------------------------------

  private async pullRequest(mount: MountEntry, payload: Json): Promise<boolean> {
    const action = String(payload.action ?? '');
    const pull = payload.pull_request as Json | undefined;
    if (!pull || !['opened', 'reopened', 'edited', 'ready_for_review', 'converted_to_draft', 'synchronize', 'closed'].includes(action)) return false;
    const branch = ownBranch(mount, pull);
    if (!branch) return false;
    let row = await this.branches.findOneBy({ mountId: mount.id, branch });
    if (!row) row = await this.linkByBranch(mount, branch, pull);
    if (!row) return false;
    const number = Number(pull.number);
    const merged = pull.merged === true || !!pull.merged_at;
    // Merged is for good: this was sent before, and comes late.
    if (row.prNumber === number && row.prState === 'merged' && !merged) return false;
    // An earlier one of the branch, edited later or heard of late: the row keeps the one it has.
    if (row.prNumber !== null && row.prNumber !== number && pull.state === 'closed' && (action !== 'closed' || (number < row.prNumber && row.prState !== 'closed'))) return false;
    const closed = merged || pull.state === 'closed' || action === 'closed';
    const headSha = typeof pull.head?.sha === 'string' ? (pull.head.sha as string) : row.headSha;
    await this.branches.update(
      { id: row.id },
      {
        prNumber: number,
        prUrl: typeof pull.html_url === 'string' ? pull.html_url : row.prUrl,
        prTitle: typeof pull.title === 'string' ? pull.title : row.prTitle,
        prState: merged ? 'merged' : closed ? 'closed' : 'open',
        prDraft: pull.draft === true,
        headSha,
        mergedAt: merged ? new Date(pull.merged_at ?? row.mergedAt ?? Date.now()) : null,
        mergeStateSha: mergeShaOf(number),
      },
    );
    if (merged && action === 'closed' && row.taskId) await this.moveToDone(mount, row);
    // Watching stops when the pull request is merged or closed (contracts/github.md, "Watching a pull request").
    if (closed) await this.watch.stop(row.id, merged ? 'merged' : 'closed');
    // A conflict with the base branch wakes it, once per head and base commit (GitHub rarely says so here: GithubConflictsService reads it after a push to the base).
    else if (pull.mergeable === false && row.watch) {
      await this.conflicts.noteConflict(row, headSha, typeof pull.base?.sha === 'string' ? pull.base.sha : '', typeof pull.base?.ref === 'string' ? pull.base.ref : row.baseBranch);
    }
    await this.conversationBranches.updatedById(row.id);
    return true;
  }

  /**
   * A pull request a person opened from a branch `otterflo/<TASK-ID>-…`: linked to that task when
   * it is in the mount's team folder. One from a chat's branch, `otterflo/chat-<8 characters>-…`:
   * linked to that chat when exactly one chat of the workspace starts so, and its person reads the
   * mount's folder (contracts/github.md, "Chats").
   */
  private async linkByBranch(mount: MountEntry, branch: string, pull: Json): Promise<GithubTaskBranch | null> {
    const chatPrefix = chatPrefixFromBranch(branch);
    if (chatPrefix) return this.linkChatBranch(mount, branch, chatPrefix, pull);
    const taskId = taskIdFromBranch(branch);
    if (!taskId) return null;
    const folder = await this.tasks.folderOf(mount.workspaceId, taskId);
    if (!folder || folder.rootId !== mount.rootId) return null;
    const starter: Array<{ started_by: string }> = await this.dataSource.query(
      `SELECT "started_by" FROM "runs" WHERE "workspace_id" = $1 AND "task_id" = $2 ORDER BY "created_at" DESC LIMIT 1`,
      [mount.workspaceId, taskId],
    );
    await this.dataSource.query(
      `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "task_id", "branch", "base_branch", "started_by")
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [mount.workspaceId, mount.id, taskId, branch, typeof pull.base?.ref === 'string' ? pull.base.ref : mount.defaultBranch, starter[0]?.started_by ?? null],
    );
    return this.branches.findOneBy({ mountId: mount.id, branch });
  }

  private async linkChatBranch(mount: MountEntry, branch: string, prefix: string, pull: Json): Promise<GithubTaskBranch | null> {
    const chats: Array<{ id: string; created_by: string }> = await this.dataSource.query(
      // A deleted chat's branch links to nothing (contracts/product-api.md, "Pin, archive and delete").
      `SELECT "id", "created_by" FROM "chats" WHERE "workspace_id" = $1 AND "id"::text LIKE $2 AND "deleted_at" IS NULL LIMIT 2`,
      [mount.workspaceId, `${prefix}%`],
    );
    if (chats.length !== 1) return null;
    const chat = chats[0]!;
    const reads: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "workspace_members" m JOIN "teams" t ON t."id" = $3 AND t."workspace_id" = m."workspace_id"
       WHERE m."workspace_id" = $1 AND m."user_id" = $2
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [mount.workspaceId, chat.created_by, mount.teamId],
    );
    if (!reads.length) return null;
    await this.dataSource.query(
      `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "chat_id", "branch", "base_branch", "started_by")
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [mount.workspaceId, mount.id, chat.id, branch, typeof pull.base?.ref === 'string' ? pull.base.ref : mount.defaultBranch, chat.created_by],
    );
    return this.branches.findOneBy({ mountId: mount.id, branch });
  }

  /**
   * A merged pull request moves its task to Done, as GitHub for the person whose run started the
   * branch, and with it the tasks in In review of the agents its runs combined on that branch
   * (contracts/github.md, "Agents a run starts").
   */
  private async moveToDone(mount: MountEntry, row: GithubTaskBranch): Promise<void> {
    if (!row.taskId) return;
    if (!row.startedBy) {
      this.logger.warn(`${mount.repo} ${row.branch} was merged, but nobody started ${row.taskId} in Otterflo, so it stays as it is.`);
      return;
    }
    try {
      await this.tasks.setStatusAs({
        workspaceId: mount.workspaceId,
        taskId: row.taskId,
        userId: row.startedBy,
        status: 'done',
        agent: { ...GITHUB_AGENT },
        onlyFrom: ['backlog', 'todo', 'in_progress', 'in_review'],
      });
    } catch (error) {
      // Storage being down passes: GitHub delivers again. A person who left, or a broken file, won't.
      if (error instanceof AppError && error.code !== 'storage_unavailable') {
        this.logger.warn(`${row.taskId} could not move to Done after ${mount.repo}#${row.prNumber} was merged: ${error.message}`);
        return;
      }
      throw error;
    }
    await this.githubRuns.combinedMerged(mount, row);
  }

  // --- comments and checks ---------------------------------------------------------------------

  private async comment(mount: MountEntry, payload: Json): Promise<boolean> {
    if (payload.action !== 'created' || !payload.issue?.pull_request || !payload.comment) return false;
    // Loop guard: bots, Otterflo's own App included, never fire routines.
    if (payload.sender?.type === 'Bot' || payload.comment.user?.type === 'Bot') return false;
    const number = Number(payload.issue.number);
    const row = await this.branches.findOneBy({ mountId: mount.id, prNumber: number });
    if (!row) return false;
    const text = typeof payload.comment.body === 'string' ? (payload.comment.body as string) : '';
    const author = String(payload.comment.user?.login ?? 'someone');
    // A watched pull request's conversation hears of it too (contracts/github.md, "Watching a pull request").
    await this.watch.note(row.id, [{ kind: 'comment', at: new Date().toISOString(), author, body: cutBody(text), url: payload.comment.html_url ?? null }]);
    // Routines' triggers fire for a task's pull request (contracts/routines.md, "GitHub").
    if (!row.taskId) return true;
    const pull: PullRef = { number, url: payload.issue.html_url ?? null, branch: row.branch };
    const event = this.firing('pull_request.comment', mount, row, pull, { comment: { author, url: payload.comment.html_url ?? null } });
    await this.routines.fire(mount.workspaceId, event, text);
    return true;
  }

  /**
   * A review of a linked pull request (`pull_request_review` `submitted`) from someone else, not a
   * bot (the App included): a watched one's conversation wakes with it. An approval with nothing
   * to fix doesn't.
   */
  private async review(mount: MountEntry, payload: Json): Promise<boolean> {
    const review = payload.review as Json | undefined;
    if (payload.action !== 'submitted' || !review || !payload.pull_request) return false;
    // The App's own reviews never wake, except those Otterflo posted for a person (contracts/pull-request-review.md, "Webhooks").
    const forPerson = isBot(payload.sender) || isBot(review.user) ? await this.postedForPerson(review.id) : null;
    if ((isBot(payload.sender) || isBot(review.user)) && !forPerson) return false;
    const row = await this.linkedRow(mount, payload.pull_request);
    if (!row) return false;
    const state = String(review.state ?? '').toLowerCase();
    const body = typeof review.body === 'string' ? (review.body as string).trim() : '';
    if (state === 'approved' || (state === 'commented' && !body)) return true;
    await this.watch.note(row.id, [
      { kind: 'review', at: new Date().toISOString(), author: forPerson ?? String(review.user?.login ?? 'someone'), state, body: cutBody(body), url: review.html_url ?? null },
    ]);
    return true;
  }

  /** A review comment on a linked pull request's lines (`pull_request_review_comment` `created`), from someone else, not a bot. */
  private async reviewComment(mount: MountEntry, payload: Json): Promise<boolean> {
    const comment = payload.comment as Json | undefined;
    if (payload.action !== 'created' || !comment || !payload.pull_request) return false;
    // A person's comment through the App wakes as theirs (contracts/pull-request-review.md, "Webhooks").
    const forPerson = isBot(payload.sender) || isBot(comment.user) ? await this.postedForPerson(comment.id) : null;
    if ((isBot(payload.sender) || isBot(comment.user)) && !forPerson) return false;
    const row = await this.linkedRow(mount, payload.pull_request);
    if (!row) return false;
    await this.watch.note(row.id, [
      {
        kind: 'review_comment',
        at: new Date().toISOString(),
        author: forPerson ?? String(comment.user?.login ?? 'someone'),
        body: cutBody(comment.body),
        path: typeof comment.path === 'string' ? comment.path : null,
        line: Number.isInteger(comment.line) ? (comment.line as number) : null,
        url: comment.html_url ?? null,
      },
    ]);
    return true;
  }

  /**
   * `github_app_authorization` `revoked`: a person removed the App from their authorized apps on
   * GitHub, so their link here needs reconnecting (GithubAccountsService.authorizationRevoked, stream
   * A's). The GitHub module can't import that module, so it is found at call time.
   */
  private async authorizationRevoked(payload: Json): Promise<boolean> {
    if (payload.action !== 'revoked') return false;
    const githubUserId = payload.sender?.id;
    if (githubUserId === undefined || githubUserId === null) return false;
    const { GithubAccountsService } = await import('../../github-accounts/services/github-accounts.service.js');
    const accounts = this.moduleRef.get(GithubAccountsService, { strict: false });
    await accounts.authorizationRevoked(String(githubUserId));
    return true;
  }

  /** "Alex Morgan via Otterflo" when Otterflo posted this comment or review through the App for a person; else null. */
  private async postedForPerson(id: unknown): Promise<string | null> {
    if (id === undefined || id === null) return null;
    const rows: Array<{ name: string | null }> = await this.dataSource
      .query(
        `SELECT COALESCE(NULLIF(u."name", ''), u."email") AS "name" FROM "github_posted_comments" p JOIN "users" u ON u."id" = p."user_id"
         WHERE p."github_id" = $1 AND p."acted_as" = 'app' AND p."user_id" IS NOT NULL LIMIT 1`,
        [String(id)],
      )
      .catch(() => []);
    return rows[0]?.name ? `${rows[0].name} via Otterflo` : null;
  }

  /** The pull requests an event is about, and the parts of their page it changes. */
  private async signalPulls(mount: MountEntry, event: string, payload: Json): Promise<void> {
    const base = { workspaceId: mount.workspaceId, mountId: mount.id, repo: mount.repo };
    const action = typeof payload.action === 'string' ? payload.action : null;
    const raise = (number: unknown, parts = partsOf(event, action), extra: Pick<PullSignal, 'body' | 'ask'> = {}) =>
      Number.isInteger(Number(number)) && Number(number) > 0 ? pullSignals.raise({ ...base, number: Number(number), parts, ...extra }) : Promise.resolve();
    switch (event) {
      case 'pull_request': {
        const pull = payload.pull_request as Json | undefined;
        const edited = action === 'edited' && payload.changes?.body && typeof pull?.body === 'string';
        // Into another base now: whether it merges there is another question.
        const parts = action === 'edited' && payload.changes?.base ? mergeParts(partsOf(event, action), ['merge']) : partsOf(event, action);
        await raise(pull?.number, parts, edited ? { body: { text: pull!.body as string, editor: typeof payload.sender?.login === 'string' ? payload.sender.login : null } } : {});
        return;
      }
      case 'pull_request_review':
      case 'pull_request_review_comment':
      case 'pull_request_review_thread':
        await raise(payload.pull_request?.number);
        return;
      case 'issue_comment':
        if (payload.issue?.pull_request) await raise(payload.issue.number);
        return;
      case 'check_run':
      case 'check_suite': {
        const check = (payload.check_run ?? payload.check_suite) as Json | undefined;
        const named: unknown[] = Array.isArray(check?.pull_requests) ? (check!.pull_requests as Json[]).map((ref) => ref.number) : [];
        const ask = check?.status === 'completed' || action === 'completed' ? 'soon' : 'later';
        // GitHub can leave out which pull requests its commit is of.
        for (const number of named.length ? named : await this.pullsAt(mount, check?.head_sha)) await raise(number, undefined, { ask });
        return;
      }
      case 'status': {
        for (const number of await this.pullsAt(mount, payload.sha)) await raise(number, undefined, { ask: payload.state === 'pending' ? 'later' : 'soon' });
        return;
      }
      case 'push': {
        const branch = typeof payload.ref === 'string' && payload.ref.startsWith('refs/heads/') ? payload.ref.slice('refs/heads/'.length) : null;
        if (!branch) return;
        const rows: Array<{ pr_number: number; head: boolean }> = await this.dataSource.query(
          `SELECT "pr_number", "branch" = $2 AS "head" FROM "github_task_branches" WHERE "mount_id" = $1 AND "pr_number" IS NOT NULL AND "pr_state" = 'open' AND ("branch" = $2 OR "base_branch" = $2)
           ORDER BY "head" DESC, "updated_at" DESC`,
          [mount.id, branch],
        );
        for (const [index, row] of rows.entries()) await raise(row.pr_number, partsOf('push', null, { base: !row.head }), index < MERGE_READS_PER_PUSH ? {} : { ask: 'never' });
        return;
      }
      default:
        return;
    }
  }

  /** The conversations' pull requests a commit is the newest of. */
  private async pullsAt(mount: MountEntry, sha: unknown): Promise<number[]> {
    const rows: Array<{ pr_number: number }> = await this.dataSource.query(
      `SELECT "pr_number" FROM "github_task_branches" WHERE "mount_id" = $1 AND "pr_number" IS NOT NULL AND ("head_sha" = $2 OR "pushed_sha" = $2)`,
      [mount.id, String(sha ?? '')],
    );
    return rows.map((row) => row.pr_number);
  }

  /** The branch row a pull request in a payload is linked to: by its head branch, else its number. */
  private async linkedRow(mount: MountEntry, pull: Json): Promise<GithubTaskBranch | null> {
    const branch = ownBranch(mount, pull);
    return (
      (branch ? await this.branches.findOneBy({ mountId: mount.id, branch }) : null) ??
      (Number.isInteger(Number(pull.number)) ? await this.branches.findOneBy({ mountId: mount.id, prNumber: Number(pull.number) }) : null)
    );
  }

  private async checkFailed(mount: MountEntry, action: unknown, check: Json | undefined, name: string): Promise<boolean> {
    if (action !== 'completed' || !check || !FAILED_CONCLUSIONS.has(String(check.conclusion ?? ''))) return false;
    const pulls = Array.isArray(check.pull_requests) ? (check.pull_requests as Json[]) : [];
    let touched = false;
    for (const ref of pulls) {
      const branch = ownBranch(mount, ref);
      const row =
        (branch ? await this.branches.findOneBy({ mountId: mount.id, branch }) : null) ??
        (await this.branches.findOneBy({ mountId: mount.id, prNumber: Number(ref.number) }));
      if (!row) continue;
      touched = true;
      const headSha = typeof check.head_sha === 'string' ? (check.head_sha as string) : null;
      const failed = { name: String(name).slice(0, 200), conclusion: String(check.conclusion), url: (check.html_url ?? check.details_url ?? null) as string | null };
      // A watched pull request's conversation wakes to fix it (contracts/github.md, "Watching a pull request").
      await this.watch.note(row.id, [{ kind: 'check_failed', at: new Date().toISOString(), ...failed, headSha }]);
      if (!row.taskId) continue;
      const event = this.firing('check.failed', mount, row, { number: Number(ref.number), url: row.prUrl, branch: row.branch }, { headSha, check: failed });
      await this.routines.fire(mount.workspaceId, event, null);
    }
    return touched;
  }

  /**
   * A commit status (`status`, contracts/github.md, "Webhooks"): CI that reports statuses, not
   * check runs. On the head of a linked branch (its pull request's head, else its pushed commit;
   * a branch whose head isn't known yet, by the branches GitHub names), `failure` or `error` counts
   * as a failed check: it wakes a watched pull request and fires `check.failed` triggers, as a
   * failed check run does. Every state updates the branch's strip and Code card.
   */
  private async status(mount: MountEntry, payload: Json): Promise<boolean> {
    const sha = typeof payload.sha === 'string' ? (payload.sha as string) : null;
    const context = typeof payload.context === 'string' ? (payload.context as string).trim() : '';
    if (!sha || !context) return false;
    const named = (Array.isArray(payload.branches) ? (payload.branches as Json[]) : []).map((branch) => branch?.name).filter((name): name is string => typeof name === 'string');
    const candidates = await this.branches.find({
      where: [{ mountId: mount.id, headSha: sha }, { mountId: mount.id, pushedSha: sha }, ...(named.length ? [{ mountId: mount.id, branch: In(named.slice(0, 10)) }] : [])],
    });
    const rows = candidates.filter((row) => (row.headSha ?? row.pushedSha) === sha || (!row.headSha && !row.pushedSha));
    if (!rows.length) return false;
    const state = String(payload.state ?? '');
    const failed = state === 'failure' || state === 'error';
    for (const row of rows) {
      if (failed && row.prNumber !== null && row.prState === 'open') {
        const check = { name: context.slice(0, 200), conclusion: 'failure', url: typeof payload.target_url === 'string' ? (payload.target_url as string) : null };
        await this.watch.note(row.id, [{ kind: 'check_failed', at: new Date().toISOString(), ...check, headSha: sha }]);
        if (row.taskId) await this.routines.fire(mount.workspaceId, this.firing('check.failed', mount, row, { number: row.prNumber, url: row.prUrl, branch: row.branch }, { headSha: sha, check }), null);
      }
      await this.conversationBranches.updatedById(row.id);
    }
    return true;
  }

  private firing(
    event: GithubFiring['event'],
    mount: MountEntry,
    row: GithubTaskBranch,
    pull: PullRef,
    extra: Partial<Pick<GithubFiring, 'headSha' | 'check' | 'comment'>>,
  ): GithubFiring {
    return {
      event,
      repo: mount.repo,
      pullRequest: { number: pull.number, url: pull.url ?? row.prUrl ?? '', branch: pull.branch ?? row.branch },
      // Routines fire for a task's branch only: the callers check.
      taskId: row.taskId ?? '',
      headSha: extra.headSha ?? row.headSha,
      check: extra.check ?? null,
      comment: extra.comment ?? null,
    };
  }

  private async push(mount: MountEntry, payload: Json): Promise<boolean> {
    // The next read of the repo fetches its mirror first (contracts/github.md, "Where reads come from").
    await this.mirror.stale(mount.workspaceId, mount.repo);
    const ref = typeof payload.ref === 'string' ? (payload.ref as string) : '';
    if (!ref.startsWith('refs/heads/') || typeof payload.after !== 'string') return false;
    const pushed = ref.slice('refs/heads/'.length);
    // A push to the default branch may change its README: the repo's info is read again (contracts/github.md, "Repo info").
    if (pushed === mount.defaultBranch) this.info.refreshSoon(mount.id);
    // The base of watched pull requests moved: GitHub works out soon whether they still merge ("Watching a pull request").
    const based = /^0+$/.test(payload.after) ? 0 : await this.conflicts.baseMoved(mount, pushed, payload.after);
    const row = await this.branches.findOneBy({ mountId: mount.id, branch: pushed });
    if (!row) return based > 0;
    // Deleted, as after a merge: its last commit is still the one its pull request ended with.
    if (!/^0+$/.test(payload.after)) await this.branches.update({ id: row.id }, { headSha: payload.after });
    // New commits on a watched branch, whoever pushed them, count as progress.
    if (payload.after !== row.headSha && payload.after !== row.pushedSha && !/^0+$/.test(payload.after)) await this.watch.progress(row.id);
    await this.conversationBranches.updatedById(row.id);
    return true;
  }
}

/**
 * The mount's own branch that a pull request in a payload is from. Null for a fork's: anyone can
 * give a branch there a conversation's name. GitHub names no repo for a fork that is gone, and a
 * check's pull requests come without its full name.
 */
function ownBranch(mount: MountEntry, pull: Json): string | null {
  const repo = pull.head?.repo as Json | null | undefined;
  if (repo === null || (typeof repo?.full_name === 'string' && repo.full_name.toLowerCase() !== mount.repo.toLowerCase())) return null;
  return typeof pull.head?.ref === 'string' ? (pull.head.ref as string) : null;
}

/** A sender GitHub marks as a bot: Otterflo's own App included (the loop guard). */
function isBot(user: Json | undefined): boolean {
  return user?.type === 'Bot';
}
