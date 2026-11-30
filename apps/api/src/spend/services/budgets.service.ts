import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { monthKey, monthOf, parseMonth, percentOf } from '../lib/budget-math.js';
import type { BudgetScope } from '../lib/spend-types.js';
import type { BudgetDto, BudgetsDto, SetBudgetDto } from '../dto/spend.dto.js';

/** A raise for this month, as Raise the budget records it. */
export interface RaiseInput {
  budgetId: string;
  amountCents: number;
  /** The request it answers, if one. */
  requestId?: string | null;
}

interface BudgetListRow {
  id: string;
  scope: BudgetScope;
  team_id: string | null;
  team_name: string | null;
  user_id: string | null;
  user_name: string | null;
  workspace_name: string;
  limit_cents: number;
  updated_at: Date;
  updated_by: string | null;
  updater_name: string | null;
  spent: string | null;
  held: string | null;
  raised: string | null;
}

/** `?month=`, or this month. */
export function monthParam(value: string | undefined): string {
  if (!value) return monthOf(new Date());
  const month = parseMonth(value);
  if (!month) throw invalid('month must be a month such as 2026-11.');
  return month;
}

/** Monthly budgets: the workspace's, its teams' and its people's (contracts/spend.md). */
@Injectable()
export class BudgetsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
  ) {}

  /** Every budget for owners and admins; for members the ones that charge them. */
  async list(actor: Actor, workspaceId: string, monthValue?: string): Promise<BudgetsDto> {
    const membership = await this.access.membership(actor, workspaceId);
    const month = monthParam(monthValue);
    const everyone = membership.role !== 'member';
    const budgets = await this.rows(workspaceId, month, everyone ? null : actor.userId);
    return { month: monthKey(month), budgets: budgets.map((row) => toBudgetDto(row, month)) };
  }

  /** Sets a scope's budget, or changes its limit. */
  async set(actor: Actor, workspaceId: string, input: SetBudgetDto): Promise<BudgetDto> {
    await this.access.requireAdmin(actor, workspaceId, 'set budgets');
    const teamId = input.scope === 'team' ? input.teamId : null;
    const userId = input.scope === 'person' ? input.userId : null;
    if (input.scope === 'team') {
      if (!teamId) throw invalid('A team budget needs teamId.');
      const found: unknown[] = isUuid(teamId) ? await this.dataSource.query(`SELECT 1 FROM "teams" WHERE "id" = $1 AND "workspace_id" = $2`, [teamId, workspaceId]) : [];
      if (!found.length) throw invalid('That team is not in this workspace.');
    } else if (input.teamId) throw invalid('teamId goes only with a team budget.');
    if (input.scope === 'person') {
      if (!userId) throw invalid('A person budget needs userId.');
      if (!(await this.access.isMember(workspaceId, userId))) throw invalid('That person is not a member of this workspace.');
    } else if (input.userId) throw invalid('userId goes only with a person budget.');

    const rows: Array<{ id: string }> = await this.dataSource.query(
      `INSERT INTO "spend_budgets" ("workspace_id", "scope", "team_id", "user_id", "limit_cents", "updated_by")
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT ("workspace_id", "scope", COALESCE("team_id", "user_id", '00000000-0000-0000-0000-000000000000'::uuid))
       DO UPDATE SET "limit_cents" = EXCLUDED."limit_cents", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()
       RETURNING "id"`,
      [workspaceId, input.scope, teamId, userId, input.limitCents, actor.userId],
    );
    const month = monthOf(new Date());
    const row = (await this.rows(workspaceId, month, null)).find((budget) => budget.id === rows[0]!.id);
    return toBudgetDto(row!, month);
  }

  /**
   * Raise the budget (contracts/spend.md, "Asking to go over"): adds `amountCents` to the budget's
   * limit for this month only, and records the grant. Owners and admins, signed in or with a key.
   */
  async raise(actor: Actor, workspaceId: string, input: RaiseInput): Promise<BudgetDto> {
    const membership = await this.access.membership(actor, workspaceId);
    if (membership.role === 'member') throw forbidden('Only owners and admins can raise a budget.');
    const month = monthOf(new Date());
    const found: unknown[] = isUuid(input.budgetId)
      ? await this.dataSource.query(`SELECT 1 FROM "spend_budgets" WHERE "id" = $1 AND "workspace_id" = $2`, [input.budgetId, workspaceId])
      : [];
    if (!found.length) throw notFound('Budget not found.');
    await this.dataSource.query(
      `INSERT INTO "spend_grants" ("workspace_id", "budget_id", "month", "kind", "amount_cents", "request_id", "granted_by") VALUES ($1, $2, $3, 'raise', $4, $5, $6)`,
      [workspaceId, input.budgetId, month, input.amountCents, input.requestId ?? null, actor.userId],
    );
    const row = (await this.rows(workspaceId, month, null)).find((budget) => budget.id === input.budgetId);
    if (!row) throw notFound('Budget not found.');
    return toBudgetDto(row, month);
  }

  async remove(actor: Actor, workspaceId: string, budgetId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'remove budgets');
    const rows: unknown[] = isUuid(budgetId)
      ? await this.dataSource.query(`DELETE FROM "spend_budgets" WHERE "id" = $1 AND "workspace_id" = $2 RETURNING "id"`, [budgetId, workspaceId])
      : [];
    const deleted = Array.isArray(rows[0]) ? (rows[0] as unknown[]) : rows;
    if (!deleted.length) throw notFound('Budget not found.');
  }

  /** Budgets with the month's spend. `userId`: only those that charge this person. */
  private rows(workspaceId: string, month: string, userId: string | null): Promise<BudgetListRow[]> {
    return this.dataSource.query(
      `SELECT b."id", b."scope", b."team_id", tm."name" AS "team_name", b."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "user_name",
              w."name" AS "workspace_name", b."limit_cents", b."updated_at", b."updated_by",
              COALESCE(NULLIF(up."name", ''), up."email") AS "updater_name", t."spent_cents" AS "spent", t."held_cents" AS "held",
              (SELECT SUM(g."amount_cents") FROM "spend_grants" g WHERE g."budget_id" = b."id" AND g."month" = $2 AND g."kind" = 'raise') AS "raised"
       FROM "spend_budgets" b
       JOIN "workspaces" w ON w."id" = b."workspace_id"
       LEFT JOIN "teams" tm ON tm."id" = b."team_id"
       LEFT JOIN "users" u ON u."id" = b."user_id"
       LEFT JOIN "users" up ON up."id" = b."updated_by"
       LEFT JOIN "spend_totals" t ON t."workspace_id" = b."workspace_id" AND t."month" = $2 AND t."scope" = b."scope"
         AND t."subject_id" = COALESCE(b."team_id", b."user_id", b."workspace_id")
       WHERE b."workspace_id" = $1
         AND ($3::uuid IS NULL OR b."scope" = 'workspace' OR b."user_id" = $3::uuid
           OR (b."scope" = 'team' AND (tm."is_general" OR EXISTS (SELECT 1 FROM "team_members" m WHERE m."team_id" = b."team_id" AND m."user_id" = $3::uuid))))
       ORDER BY CASE b."scope" WHEN 'workspace' THEN 0 WHEN 'team' THEN 1 ELSE 2 END, COALESCE(tm."name", u."name", '') ASC, b."id" ASC`,
      [workspaceId, month, userId],
    );
  }
}

function toBudgetDto(row: BudgetListRow, month: string): BudgetDto {
  const spentCents = Number(row.spent ?? 0);
  const raisedCents = Number(row.raised ?? 0);
  const name = row.scope === 'workspace' ? row.workspace_name : row.scope === 'team' ? (row.team_name ?? 'Team') : (row.user_name ?? 'Former member');
  return {
    id: row.id,
    scope: row.scope,
    team: row.team_id ? { id: row.team_id, name: row.team_name ?? 'Team' } : null,
    person: row.user_id ? { userId: row.user_id, name: row.user_name ?? 'Former member' } : null,
    name,
    limitCents: row.limit_cents,
    raisedCents,
    month: monthKey(month),
    spentCents,
    heldCents: Number(row.held ?? 0),
    percent: percentOf(row.limit_cents + raisedCents, spentCents),
    updatedAt: row.updated_at,
    updatedBy: row.updated_by ? { userId: row.updated_by, name: row.updater_name ?? 'Former member' } : null,
  };
}
