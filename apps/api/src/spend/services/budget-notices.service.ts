import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { levelsReached, monthKey } from '../lib/budget-math.js';
import { type BudgetScope, type BudgetState, kindOfLevel, type NoticeLevel } from '../lib/spend-types.js';
import type { InboxBudgetNoticeDto, ListBudgetNoticesQueryDto, MarkBudgetNoticesDoneDto } from '../dto/spend.dto.js';

interface NoticeRow {
  id: string;
  level: NoticeLevel;
  month: string;
  limit_cents: number;
  spent_cents: string;
  created_at: Date;
  done_at: Date | null;
  budget_id: string;
  scope: BudgetScope;
  team_id: string | null;
  user_id: string | null;
  name: string | null;
}

/**
 * A budget's 80% and 100% Inbox items (contracts/spend.md, "At 80% and 100%"): `budget_warning`
 * and `budget_spent`. They go to the workspace's owners and admins, worked out when the Inbox is
 * read; each person marks their own done.
 */
@Injectable()
export class BudgetNoticesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
  ) {}

  /**
   * Adds the items for the levels these budgets reached this month, once per budget, month, level
   * and limit. `refusedBudgetId`: a budget that refused a run or a slice, which counts as 100%.
   */
  async reached(workspaceId: string, month: string, budgets: readonly BudgetState[], refusedBudgetId?: string): Promise<void> {
    for (const budget of budgets) {
      const levels = new Set(levelsReached(budget.limitCents, budget.spentCents));
      if (budget.budgetId === refusedBudgetId) levels.add(100);
      for (const level of levels) {
        await this.dataSource.query(
          `INSERT INTO "budget_notices" ("workspace_id", "budget_id", "month", "level", "limit_cents", "spent_cents")
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT ("budget_id", "month", "level", "limit_cents") DO NOTHING`,
          [workspaceId, budget.budgetId, month, level, budget.limitCents, budget.spentCents],
        );
      }
    }
  }

  /**
   * The caller's budget items, newest first. Members have none. A `budget_warning` gives way to
   * the same budget's `budget_spent` for the month and limit.
   */
  async list(actor: Actor, workspaceId: string, query: ListBudgetNoticesQueryDto = {}): Promise<InboxBudgetNoticeDto[]> {
    const membership = await this.access.membership(actor, workspaceId);
    if (membership.role === 'member') return [];
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const rows: NoticeRow[] = await this.dataSource.query(
      `SELECT n."id", n."level", n."month"::text AS "month", n."limit_cents", n."spent_cents", n."created_at", d."done_at",
              b."id" AS "budget_id", b."scope", b."team_id", b."user_id",
              CASE b."scope" WHEN 'workspace' THEN w."name" WHEN 'team' THEN tm."name" ELSE COALESCE(NULLIF(u."name", ''), u."email") END AS "name"
       FROM "budget_notices" n
       JOIN "spend_budgets" b ON b."id" = n."budget_id"
       JOIN "workspaces" w ON w."id" = n."workspace_id"
       LEFT JOIN "teams" tm ON tm."id" = b."team_id"
       LEFT JOIN "users" u ON u."id" = b."user_id"
       LEFT JOIN "budget_notice_done" d ON d."notice_id" = n."id" AND d."user_id" = $2
       WHERE n."workspace_id" = $1
         AND NOT (n."level" = 80 AND EXISTS (
           SELECT 1 FROM "budget_notices" s
           WHERE s."budget_id" = n."budget_id" AND s."month" = n."month" AND s."limit_cents" = n."limit_cents" AND s."level" = 100))
         AND ($3 = 'all' OR ($3 = 'open' AND d."done_at" IS NULL) OR ($3 = 'handled' AND d."done_at" IS NOT NULL))
         AND ($4::timestamptz IS NULL OR COALESCE(d."done_at", n."created_at") >= $4::timestamptz)
       ORDER BY COALESCE(d."done_at", n."created_at") DESC, n."id" DESC
       LIMIT $5`,
      [workspaceId, actor.userId, status, since, Math.min(Math.max(query.limit ?? 100, 1), 200)],
    );
    return rows.map((row) => ({
      id: row.id,
      kind: kindOfLevel(row.level),
      budget: {
        id: row.budget_id,
        scope: row.scope,
        name: row.name ?? 'Former member',
        teamId: row.team_id,
        userId: row.user_id,
      },
      month: monthKey(row.month),
      limitCents: row.limit_cents,
      spentCents: Number(row.spent_cents),
      createdAt: row.created_at,
      doneAt: row.done_at,
    }));
  }

  /** Marks the caller's items done: those named, or with `all` every one still open. */
  async markDone(actor: Actor, workspaceId: string, input: MarkBudgetNoticesDoneDto): Promise<{ noticeIds: string[] }> {
    const membership = await this.access.membership(actor, workspaceId);
    if (!input.all && !input.noticeIds?.length) throw invalid('Send the noticeIds of the items to mark done, or all: true.');
    if (membership.role === 'member') return { noticeIds: [] };
    const ids = input.all ? (await this.list(actor, workspaceId, { status: 'open', limit: 200 })).map((notice) => notice.id) : [...new Set(input.noticeIds)];
    if (!ids.length) return { noticeIds: [] };
    const rows: Array<{ notice_id: string }> = await this.dataSource
      .query(
        `INSERT INTO "budget_notice_done" ("notice_id", "user_id")
         SELECT n."id", $3 FROM "budget_notices" n WHERE n."id" = ANY($1::uuid[]) AND n."workspace_id" = $2
         ON CONFLICT DO NOTHING RETURNING "notice_id"`,
        [ids, workspaceId, actor.userId],
      )
      .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as Array<{ notice_id: string }>) : (result as Array<{ notice_id: string }>)));
    return { noticeIds: rows.map((row) => row.notice_id) };
  }
}
