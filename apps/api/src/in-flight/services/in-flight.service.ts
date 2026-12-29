import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { ApprovalsService } from '../../approvals/services/approvals.service.js';
import { AppError } from '../../common/lib/errors.js';
import { GithubToolsService } from '../../github/services/github-tools.service.js';
import { isGoingStatus } from '../../runs/lib/run-types.js';
import { ActiveRunsService } from '../../runs/services/active-runs.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { type HelperView, isGoingHelper } from '../../swarms/lib/swarm-types.js';
import { SwarmViewsService } from '../../swarms/services/swarm-views.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { InFlightDto, InFlightLeadDto, InFlightPullRequestDto } from '../dto/in-flight.dto.js';

/** At most this many leads and pull requests on the page. */
const MAX_LEADS = 30;
const MAX_PULLS = 50;
/** A finished agent whose pull request is open this long or less still shows its lead. */
const REVIEW_DAYS = 14;

/** Whether a helper still asks something of the person: going, or finished with its pull request open. Files it changed wait for nobody. */
export function carried(helper: Pick<HelperView, 'state' | 'review'>): boolean {
  return isGoingHelper(helper.state) || (helper.state === 'finished' && helper.review?.pullRequest?.state === 'open');
}

/**
 * In flight (contracts/agent-swarms.md, "In flight"): one page per person of everything their agents
 * are carrying, across chats, tasks and places. Each list in the shapes the screens already use, so
 * the same events keep it live: the person's open cards, their leads with the agents they started,
 * their conversations' open pull requests, and their runs at work.
 */
@Injectable()
export class InFlightService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly approvals: ApprovalsService,
    private readonly activeRuns: ActiveRunsService,
    private readonly runs: RunsService,
    private readonly views: SwarmViewsService,
    private readonly github: GithubToolsService,
    private readonly shareRoots: ShareRootsService,
  ) {}

  async of(actor: Actor, workspaceId: string): Promise<InFlightDto> {
    await this.access.membership(actor, workspaceId);
    const [cards, active, leads, pullRequests] = await Promise.all([
      this.approvals.list(actor, workspaceId, { status: 'pending' }),
      this.activeRuns.list(actor, workspaceId),
      this.leads(actor, workspaceId),
      this.pullRequests(actor, workspaceId),
    ]);
    return {
      // Oldest first: the one waiting longest leads.
      cards: [...cards].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
      leads,
      pullRequests,
      runs: active.filter((run) => run.startedBy.userId === actor.userId),
    };
  }

  /** The person's leads, a run or a local agent, while any of their agents is going or has a pull request open. */
  private async leads(actor: Actor, workspaceId: string): Promise<InFlightLeadDto[]> {
    const rows: Array<{ id: string; lead_run_id: string | null; lead_agent: { id: string; name: string }; device: string | null; lead_status: string | null }> = await this.dataSource.query(
      `SELECT s."id", s."lead_run_id", s."lead_agent", c."device", l."status" AS "lead_status"
       FROM "swarms" s
       LEFT JOIN "runs" l ON l."id" = s."lead_run_id"
       LEFT JOIN "agent_connections" c ON c."id" = s."lead_connection_id"
       WHERE s."workspace_id" = $1 AND s."person_id" = $2
         AND EXISTS (SELECT 1 FROM "swarm_helpers" h WHERE h."swarm_id" = s."id"
           AND (h."state" IN ('pending', 'queued') OR (h."state" = 'finished' AND h."ended_at" > now() - make_interval(days => $3))))
         AND (l."chat_id" IS NULL OR NOT EXISTS (SELECT 1 FROM "chats" ch WHERE ch."id" = l."chat_id" AND ch."deleted_at" IS NOT NULL))
       ORDER BY s."created_at" DESC LIMIT ${MAX_LEADS}`,
      [workspaceId, actor.userId, REVIEW_DAYS],
    );
    const leads: InFlightLeadDto[] = [];
    for (const row of rows) {
      const helpers = await this.views.views(await this.views.rowsOf(row.id));
      const leadGoing = !!row.lead_status && isGoingStatus(row.lead_status as never);
      if (!helpers.length || !(leadGoing || helpers.some(carried))) continue;
      const lead = row.lead_run_id ? await this.leadRun(actor, row.lead_run_id) : null;
      leads.push({
        swarm: { id: row.id },
        lead,
        agent: { id: row.lead_agent.id, name: row.lead_agent.name },
        device: row.lead_run_id ? null : row.device,
        helpers: helpers as unknown as Array<Record<string, unknown>>,
      });
    }
    return leads;
  }

  /** A lead run as `GET /v1/runs/:runId` sends it, with its chat's or task's title. */
  private async leadRun(actor: Actor, runId: string): Promise<Record<string, unknown> | null> {
    try {
      const run = await this.runs.get(actor, runId);
      const titles: Array<{ title: string | null }> = await this.dataSource.query(
        `SELECT COALESCE(c."title", (SELECT ti."title" FROM "task_index" ti WHERE ti."workspace_id" = r."workspace_id" AND ti."task_id" = r."task_id" LIMIT 1)) AS "title"
         FROM "runs" r LEFT JOIN "chats" c ON c."id" = r."chat_id" WHERE r."id" = $1`,
        [runId],
      );
      return { ...(run as unknown as Record<string, unknown>), title: titles[0]?.title ?? (run.kind === 'chat' ? 'New chat' : (run.taskId ?? '')) };
    } catch (error) {
      if (error instanceof AppError) return null;
      throw error;
    }
  }

  /** The open pull requests of the person's conversations: chats they made, and task branches their runs started. */
  private async pullRequests(actor: Actor, workspaceId: string): Promise<InFlightPullRequestDto[]> {
    const rows: Array<{
      id: string;
      mount_id: string | null;
      task_id: string | null;
      chat_id: string | null;
      pr_number: number;
      pr_url: string | null;
      pr_title: string | null;
      head_sha: string | null;
      pushed_sha: string | null;
      watch: boolean;
      repo: string;
      installation_id: string;
      chat_title: string | null;
      task_title: string | null;
    }> = await this.dataSource.query(
      `SELECT b."id", b."task_id", b."chat_id", b."pr_number", b."pr_url", b."pr_title", b."head_sha", b."pushed_sha", b."watch",
         CASE WHEN t."root_id" = ANY($3::uuid[]) THEN m."id" END AS "mount_id", m."repo", m."installation_id", c."title" AS "chat_title",
         (SELECT ti."title" FROM "task_index" ti WHERE ti."workspace_id" = b."workspace_id" AND ti."task_id" = b."task_id" LIMIT 1) AS "task_title"
       FROM "github_task_branches" b JOIN "repo_mounts" m ON m."id" = b."mount_id" JOIN "teams" t ON t."id" = m."team_id"
       LEFT JOIN "chats" c ON c."id" = b."chat_id"
       WHERE b."workspace_id" = $1 AND b."pr_number" IS NOT NULL AND b."pr_state" = 'open'
         AND ((b."chat_id" IS NOT NULL AND c."created_by" = $2 AND c."deleted_at" IS NULL) OR (b."task_id" IS NOT NULL AND b."started_by" = $2))
       ORDER BY b."updated_at" DESC LIMIT ${MAX_PULLS}`,
      [workspaceId, actor.userId, await this.shareRoots.rootsOf(workspaceId, actor.userId)],
    );
    const checks = await this.github.headChecks(
      workspaceId,
      rows.map((row) => ({ key: row.id, repo: row.repo, installationId: row.installation_id, headSha: row.head_sha ?? row.pushed_sha })),
    );
    return rows.map((row) => ({
      mountId: row.mount_id,
      repo: row.repo,
      number: row.pr_number,
      title: row.pr_title ?? `#${row.pr_number}`,
      url: row.pr_url ?? '',
      checks: checks.get(row.id) ?? null,
      watch: { on: row.watch },
      from: row.chat_id ? { kind: 'chat' as const, id: row.chat_id, title: row.chat_title ?? 'New chat' } : { kind: 'task' as const, id: row.task_id!, title: row.task_title ?? row.task_id! },
    }));
  }
}
