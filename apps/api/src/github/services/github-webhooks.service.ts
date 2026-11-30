import type { IncomingHttpHeaders } from 'node:http';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { AppError, unauthorized, unavailable } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { RoutineGithubService } from '../../routines/services/routine-github.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { WebhookResultDto } from '../dto/github.dto.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { taskIdFromBranch } from '../lib/branch-names.js';
import { GITHUB_PROVIDER, type GithubProvider, type WebhookDelivery } from '../lib/github-provider.js';
import { FAILED_CONCLUSIONS, GITHUB_AGENT, GITHUB_LIMITS, type GithubFiring } from '../lib/github-types.js';
import type { MountEntry } from '../lib/mount-entries.js';
import { GithubInstallationsService } from './github-installations.service.js';
import { RepoMirrorClient } from './repo-mirror.client.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { RepoInfoService } from './repo-info.service.js';

type Json = Record<string, any>;

const deliveryKey = (id: string) => `otterflo:github:delivery:${id}`;

/** A pull request as webhooks name it. */
interface PullRef {
  number: number;
  url: string | null;
  branch: string | null;
}

/**
 * GitHub's webhooks (contracts/github.md, "Webhooks"), through the provider that vouches for them:
 * pull requests linked to tasks, merges that move tasks to Done, and comments and failed checks
 * that fire routines' GitHub triggers.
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
  ) {}

  async receive(headers: IncomingHttpHeaders, body: Buffer): Promise<WebhookResultDto> {
    if (!(await this.provider.isConfigured())) throw unavailable("GitHub isn't set up on this server.");
    const delivery = this.provider.readWebhook(headers, body);
    if (!delivery) throw unauthorized('The webhook is not signed with this server\'s secret.');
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
    const installationId = payload.installation?.id !== undefined ? String(payload.installation.id) : null;
    if (!installationId) return false;
    if (delivery.event === 'installation') return this.installations.installationEvent(String(payload.action ?? ''), installationId);
    const installation = await this.installations.byInstallationId(installationId);
    if (!installation) return false;
    const fullName = typeof payload.repository?.full_name === 'string' ? (payload.repository.full_name as string) : null;
    if (!fullName) return false;
    const mount = (await this.mounts.forWorkspace(installation.workspaceId)).find(
      (entry) => entry.repo.toLowerCase() === fullName.toLowerCase() && entry.installationId === installationId,
    );
    if (!mount) return false;
    switch (delivery.event) {
      case 'pull_request':
        return this.pullRequest(mount, payload);
      case 'issue_comment':
        return this.comment(mount, payload);
      case 'check_suite':
        return this.checkFailed(mount, payload.action, payload.check_suite, payload.check_suite?.app?.name ?? 'Checks');
      case 'check_run':
        return this.checkFailed(mount, payload.action, payload.check_run, payload.check_run?.name ?? 'Check');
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
    const branch = typeof pull.head?.ref === 'string' ? (pull.head.ref as string) : null;
    if (!branch) return false;
    let row = await this.branches.findOneBy({ mountId: mount.id, branch });
    if (!row) row = await this.linkByBranch(mount, branch, pull);
    if (!row) return false;
    const merged = action === 'closed' && (pull.merged === true || !!pull.merged_at);
    await this.branches.update(
      { id: row.id },
      {
        prNumber: Number(pull.number),
        prUrl: typeof pull.html_url === 'string' ? pull.html_url : row.prUrl,
        prTitle: typeof pull.title === 'string' ? pull.title : row.prTitle,
        prState: merged ? 'merged' : pull.state === 'closed' ? 'closed' : 'open',
        prDraft: pull.draft === true,
        headSha: typeof pull.head?.sha === 'string' ? pull.head.sha : row.headSha,
        mergedAt: merged ? new Date(pull.merged_at ?? Date.now()) : null,
      },
    );
    if (merged) await this.moveToDone(mount, row);
    return true;
  }

  /**
   * A pull request a person opened from a branch `otterflo/<TASK-ID>-…`: linked to that task when
   * it is in the mount's team folder.
   */
  private async linkByBranch(mount: MountEntry, branch: string, pull: Json): Promise<GithubTaskBranch | null> {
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

  /** A merged pull request moves its task to Done, as GitHub for the person whose run started the branch. */
  private async moveToDone(mount: MountEntry, row: GithubTaskBranch): Promise<void> {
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
  }

  // --- comments and checks ---------------------------------------------------------------------

  private async comment(mount: MountEntry, payload: Json): Promise<boolean> {
    if (payload.action !== 'created' || !payload.issue?.pull_request || !payload.comment) return false;
    // Loop guard: bots, Otterflo's own App included, never fire routines.
    if (payload.sender?.type === 'Bot' || payload.comment.user?.type === 'Bot') return false;
    const number = Number(payload.issue.number);
    const row = await this.branches.findOneBy({ mountId: mount.id, prNumber: number });
    if (!row) return false;
    const pull: PullRef = { number, url: payload.issue.html_url ?? null, branch: row.branch };
    const event = this.firing('pull_request.comment', mount, row, pull, {
      comment: { author: String(payload.comment.user?.login ?? 'someone'), url: payload.comment.html_url ?? null },
    });
    const text = typeof payload.comment.body === 'string' ? (payload.comment.body as string) : '';
    await this.routines.fire(mount.workspaceId, event, text);
    return true;
  }

  private async checkFailed(mount: MountEntry, action: unknown, check: Json | undefined, name: string): Promise<boolean> {
    if (action !== 'completed' || !check || !FAILED_CONCLUSIONS.has(String(check.conclusion ?? ''))) return false;
    const pulls = Array.isArray(check.pull_requests) ? (check.pull_requests as Json[]) : [];
    let touched = false;
    for (const ref of pulls) {
      const branch = typeof ref.head?.ref === 'string' ? (ref.head.ref as string) : null;
      const row =
        (branch ? await this.branches.findOneBy({ mountId: mount.id, branch }) : null) ??
        (await this.branches.findOneBy({ mountId: mount.id, prNumber: Number(ref.number) }));
      if (!row) continue;
      touched = true;
      const event = this.firing('check.failed', mount, row, { number: Number(ref.number), url: row.prUrl, branch: row.branch }, {
        headSha: typeof check.head_sha === 'string' ? check.head_sha : null,
        check: { name: String(name).slice(0, 200), conclusion: String(check.conclusion), url: check.html_url ?? check.details_url ?? null },
      });
      await this.routines.fire(mount.workspaceId, event, null);
    }
    return touched;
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
      taskId: row.taskId,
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
    // A push to the default branch may change its README: the repo's info is read again (contracts/github.md, "Repo info").
    if (ref.slice('refs/heads/'.length) === mount.defaultBranch) this.info.refreshSoon(mount.id);
    const result = await this.branches.update({ mountId: mount.id, branch: ref.slice('refs/heads/'.length) }, { headSha: payload.after });
    return !!result.affected;
  }
}
