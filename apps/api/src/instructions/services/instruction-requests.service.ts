import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { diffLines, type InstructionChange, layerName, limitProblem, REQUEST_DAYS, shownStatus } from '../lib/instruction-rules.js';
import type { InstructionAuthor, InstructionsRequestView, TeamRef } from '../lib/instruction-types.js';
import { teamFilePath } from '../lib/team-file.js';
import { InstructionsService } from './instructions.service.js';

/** A claim on a request older than this is taken over: its answer never finished. */
const DECIDING_SECONDS = 30;

interface RequestRow {
  id: string;
  workspace_id: string;
  asked_by: string;
  asker_name: string | null;
  asker_email: string | null;
  scope: 'workspace' | 'team';
  team_id: string | null;
  team_name: string | null;
  team_key: string | null;
  team_root_id: string | null;
  team_is_general: boolean | null;
  change: InstructionChange;
  base_version: number;
  diff: string;
  reason: string;
  agent: { id: string; name: string } | null;
  device: string | null;
  run_id: string | null;
  connection_id: string | null;
  status: 'pending' | 'deciding' | 'approved' | 'denied' | 'expired';
  expires_at: Date;
  decided_by: string | null;
  decider_name: string | null;
  decided_at: Date | null;
  message: string | null;
  applied_version: number | null;
  done_at: Date | null;
  created_at: Date;
}

const REQUEST_SELECT = `SELECT r.*, a."name" AS "asker_name", a."email" AS "asker_email", t."name" AS "team_name", t."key" AS "team_key", t."root_id" AS "team_root_id",
         t."is_general" AS "team_is_general", d."name" AS "decider_name"
  FROM "instruction_requests" r
  LEFT JOIN "users" a ON a."id" = r."asked_by" LEFT JOIN "users" d ON d."id" = r."decided_by" LEFT JOIN "teams" t ON t."id" = r."team_id"`;

/** Rows UPDATE … RETURNING gave back, as TypeORM's raw query answers them. */
const returned = <T>(result: unknown): T[] => (Array.isArray(result) && Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

/** What asking needs: who asks (and through which agent), for which layer, and the change. */
export interface AskInput {
  workspaceId: string;
  scope: 'workspace' | 'team';
  team: TeamRef | null;
  asker: InstructionAuthor & { userId: string };
  change: InstructionChange;
  baseVersion: number;
  /** The text when asked, and the text the change would make of it: the request's diff. */
  before: string;
  after: string;
  reason: string;
}

/**
 * Agents' changes to the workspace's or a team's instructions that wait for the workspace's
 * owners and admins (contracts/agents-anywhere.md, "Instructions"): the first answer counts, a
 * request expires after 7 days, and the asker's Inbox gets the outcome until they mark it done.
 * Approving applies the change to the layer as it is then, written as the person who asked.
 */
@Injectable()
export class InstructionRequestsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly instructions: InstructionsService,
  ) {}

  async ask(input: AskInput): Promise<{ id: string; message: string }> {
    const rows: Array<{ id: string }> = await this.db.query(
      `INSERT INTO "instruction_requests" ("workspace_id", "asked_by", "scope", "team_id", "change", "base_version", "diff", "reason", "agent", "device", "run_id", "connection_id", "expires_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now() + make_interval(days => $13)) RETURNING "id"`,
      [
        input.workspaceId,
        input.asker.userId,
        input.scope,
        input.team?.id ?? null,
        JSON.stringify(input.change),
        input.baseVersion,
        diffLines(input.before, input.after),
        input.reason,
        input.asker.agent ? JSON.stringify(input.asker.agent) : null,
        input.asker.device,
        input.asker.runId,
        input.asker.connectionId,
        REQUEST_DAYS,
      ],
    );
    return { id: rows[0]!.id, message: await this.waitingMessage(input.workspaceId, input.asker.userId, input.scope, input.team) };
  }

  /**
   * A person suggests a change in Settings (`POST …/instructions/requests`): a member, to the
   * workspace's instructions, or anyone to a team's they are on (`/Marketing/AGENTS.md`). It
   * waits for the owners and admins as an agent's request does; owners and admins change the
   * workspace's themselves, and anyone who can edit a team's file does so in Files.
   */
  async suggest(
    actor: Actor,
    workspaceId: string,
    input: { scope: 'workspace' | 'team'; teamId?: string; content: string; baseVersion?: number; reason: string },
  ): Promise<{ requestId: string; message: string }> {
    if (actor.apiKey || actor.run) throw forbidden('Suggest changes signed in, in Otterflo. Agents ask with update_instructions.');
    const { role, workspace } = await this.access.membership(actor, workspaceId);
    const reason = input.reason?.trim();
    if (!reason) throw invalid('Say why in a sentence: the approvers read it.');
    let team: TeamRef | null = null;
    let current: { content: string; version: number };
    if (input.scope === 'workspace') {
      if (role !== 'member') throw invalid("You can change the workspace's instructions yourself, in Settings › Agent instructions.");
      current = await this.instructions.stored(workspace.id, 'workspace', null);
    } else {
      const teams = await this.instructions.teams(workspace.id, actor.userId);
      team = teams.mine.find((mine) => mine.id === input.teamId) ?? null;
      if (!team) throw notFound("That team isn't one you're on.");
      const { session } = await this.instructions.sessionFor(actor, workspace.id, null, [team.rootId]);
      current = await this.instructions.teamLayer(session, team);
    }
    const name = layerName(input.scope, team?.name);
    if (input.baseVersion !== undefined && input.baseVersion !== current.version) {
      throw conflict(`${name.charAt(0).toUpperCase()}${name.slice(1)} changed since you opened them. Look at them again, then suggest your change.`, { version: current.version });
    }
    const problem = limitProblem(input.scope, input.content, name);
    if (problem) throw invalid(problem);
    if (input.content === current.content) throw invalid('Nothing would change: the text is the same.');
    const asked = await this.ask({
      workspaceId: workspace.id,
      scope: input.scope,
      team,
      asker: { userId: actor.userId, name: displayName(actor), agent: null, device: null, runId: null, connectionId: null },
      change: { content: input.content },
      baseVersion: current.version,
      before: current.content,
      after: input.content,
      reason,
    });
    return { requestId: asked.id, message: asked.message };
  }

  /** "Dana Brooks or another admin approves changes to the workspace's instructions. It waits in their Inbox; carry on." */
  private async waitingMessage(workspaceId: string, askerId: string, scope: 'workspace' | 'team', team: TeamRef | null): Promise<string> {
    const rows: Array<{ name: string; email: string; user_id: string }> = await this.db.query(
      `SELECT u."name", u."email", m."user_id" FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id"
       WHERE m."workspace_id" = $1 AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%')
       ORDER BY (m."role" LIKE '%owner%') DESC, m."created_at"`,
      [workspaceId],
    );
    const what = `changes to ${layerName(scope, team?.name)}`;
    const others = rows.filter((row) => row.user_id !== askerId);
    if (!others.length) return `You approve ${what}: it waits in your Inbox. Carry on.`;
    const first = others[0]!.name?.trim() || others[0]!.email;
    const who = others.length > 1 || others.length < rows.length ? `${first} or another admin approves` : `${first} approves`;
    return `${who} ${what}. It waits in their Inbox; carry on.`;
  }

  private async row(workspaceId: string, requestId: string): Promise<RequestRow | null> {
    if (!isUuid(requestId)) return null;
    const rows: RequestRow[] = await this.db.query(`${REQUEST_SELECT} WHERE r."id" = $1 AND r."workspace_id" = $2`, [requestId, workspaceId]);
    return rows[0] ?? null;
  }

  /** Owners and admins, signed in. */
  private async approver(actor: Actor, workspaceId: string): Promise<string> {
    if (actor.apiKey || actor.run) throw forbidden('Answer requests to change instructions signed in, in Otterflo: not with an API key.');
    const membership = await this.access.membership(actor, workspaceId);
    if (membership.role === 'member') throw notFound('Request not found.');
    return membership.workspace.id;
  }

  /** Takes a pending request for this answer, so two answers at once can't both count; 409 once answered or expired. */
  private async claim(row: RequestRow): Promise<void> {
    const claimed = returned<{ id: string }>(
      await this.db.query(
        `UPDATE "instruction_requests" SET "status" = 'deciding', "updated_at" = now()
         WHERE "id" = $1 AND "expires_at" > now()
           AND ("status" = 'pending' OR ("status" = 'deciding' AND "updated_at" <= now() - make_interval(secs => $2)))
         RETURNING "id"`,
        [row.id, DECIDING_SECONDS],
      ),
    );
    if (claimed.length) return;
    const status = shownStatus(row.status, row.expires_at);
    throw conflict(status === 'expired' ? 'This request expired.' : status === 'pending' ? 'Someone is answering this request now.' : 'This request was answered already.');
  }

  private async release(requestId: string): Promise<void> {
    await this.db.query(`UPDATE "instruction_requests" SET "status" = 'pending', "updated_at" = now() WHERE "id" = $1 AND "status" = 'deciding'`, [requestId]);
  }

  /**
   * Approves: the change applies to the layer as it is now (patches must still each match once:
   * else `409` "The instructions changed since this was asked."), as the person who asked.
   */
  async approve(actor: Actor, workspaceId: string, requestId: string, message?: string): Promise<InstructionsRequestView> {
    const ws = await this.approver(actor, workspaceId);
    const row = await this.row(ws, requestId);
    if (!row) throw notFound('Request not found.');
    await this.claim(row);
    let version: number;
    try {
      version = await this.applyFor(row, actor.userId);
    } catch (error) {
      await this.release(row.id);
      if (error instanceof AppError && error.code === 'invalid') throw conflict('The instructions changed since this was asked.', { reason: error.message });
      throw error;
    }
    await this.db.query(
      `UPDATE "instruction_requests" SET "status" = 'approved', "decided_by" = $2, "decided_at" = now(), "message" = $3, "applied_version" = $4,
         "done_at" = CASE WHEN "asked_by" = $2 THEN now() ELSE "done_at" END, "updated_at" = now()
       WHERE "id" = $1`,
      [row.id, actor.userId, message?.trim() || null, version],
    );
    return this.view(actor, ws, row.id);
  }

  /** Applies a request's change as its asker, the agent it came through named on the version. */
  private async applyFor(row: RequestRow, approvedBy: string): Promise<number> {
    const asker = await this.instructions.person(row.asked_by);
    const author: InstructionAuthor = {
      userId: row.asked_by,
      name: row.asker_name?.trim() || row.asker_email || 'Former member',
      agent: row.agent,
      device: row.device,
      runId: row.run_id,
      connectionId: row.connection_id,
    };
    if (row.scope === 'workspace') {
      return (await this.instructions.apply({ workspaceId: row.workspace_id, scope: 'workspace', team: null, userId: null, change: row.change, reason: row.reason, author, approvedBy })).version;
    }
    const team: TeamRef = { id: row.team_id!, name: row.team_name!, key: row.team_key!, rootId: row.team_root_id!, isGeneral: !!row.team_is_general };
    const { session, writes } = await this.instructions.sessionFor(asker, row.workspace_id, row.agent, [team.rootId]);
    if (!writes(team.rootId)) throw conflict(`${author.name} can no longer change ${teamFilePath(team.name)}, so this can't be applied.`);
    return (await this.instructions.apply({ workspaceId: row.workspace_id, scope: 'team', team, userId: null, change: row.change, reason: row.reason, author, approvedBy }, session)).version;
  }

  async deny(actor: Actor, workspaceId: string, requestId: string, message?: string): Promise<InstructionsRequestView> {
    const ws = await this.approver(actor, workspaceId);
    const row = await this.row(ws, requestId);
    if (!row) throw notFound('Request not found.');
    await this.claim(row);
    await this.db.query(
      `UPDATE "instruction_requests" SET "status" = 'denied', "decided_by" = $2, "decided_at" = now(), "message" = $3,
         "done_at" = CASE WHEN "asked_by" = $2 THEN now() ELSE "done_at" END, "updated_at" = now()
       WHERE "id" = $1`,
      [row.id, actor.userId, message?.trim() || null],
    );
    return this.view(actor, ws, row.id);
  }

  /** A request as the caller sees it: one they may answer, or their own. */
  async view(actor: Actor, workspaceId: string, requestId: string): Promise<InstructionsRequestView> {
    const { role, workspace } = await this.access.membership(actor, workspaceId);
    const row = await this.row(workspace.id, requestId);
    if (!row || (row.asked_by !== actor.userId && role === 'member')) throw notFound('Request not found.');
    return this.toView(row, actor.userId, role !== 'member');
  }

  /**
   * The Inbox (`GET /v1/workspaces/:id/inbox/instructions`): for owners and admins, the requests
   * waiting for an answer (open) and those they answered (handled); for everyone, their own
   * requests' outcomes, open until they mark them done.
   */
  async inbox(actor: Actor, workspaceId: string, query: { status?: 'open' | 'handled' | 'all'; since?: string; limit?: number } = {}): Promise<InstructionsRequestView[]> {
    const { role, workspace } = await this.access.membership(actor, workspaceId);
    const approver = role !== 'member';
    const status = query.status ?? 'all';
    if (!['open', 'handled', 'all'].includes(status)) throw invalid('status is open, handled or all.');
    const since = query.since ? new Date(query.since) : null;
    if (since && Number.isNaN(since.getTime())) throw invalid('since is a date and time, such as 2026-11-28T00:00:00Z.');
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 200);
    const rows: RequestRow[] = await this.db.query(
      `${REQUEST_SELECT}
       WHERE r."workspace_id" = $1 AND (
         ($3 AND r."status" IN ('pending', 'deciding') AND r."expires_at" > now())
         OR ($3 AND r."decided_by" = $2 AND r."asked_by" <> $2)
         OR r."asked_by" = $2
       )
       ORDER BY COALESCE(r."decided_at", r."created_at") DESC, r."id" DESC LIMIT 1000`,
      [workspace.id, actor.userId, approver],
    );
    const views = rows.map((row) => this.toView(row, actor.userId, approver));
    const open = (view: InstructionsRequestView) => (view.kind === 'instructions_request' ? view.status === 'pending' : view.doneAt === null);
    return views
      .filter((view) => status === 'all' || (status === 'open') === open(view))
      .filter((view) => !since || new Date(open(view) ? view.createdAt : (view.handledAt ?? view.createdAt)).getTime() >= since.getTime())
      .slice(0, limit);
  }

  /** The caller marks outcomes of their own requests done: answered or expired ones. */
  async markDone(actor: Actor, workspaceId: string, input: { requestIds?: string[]; all?: boolean }): Promise<{ requestIds: string[] }> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    if (!input.all && !input.requestIds?.length) throw invalid('Send the requestIds to mark done, or all: true.');
    const rows = returned<{ id: string }>(
      await this.db.query(
        `UPDATE "instruction_requests" SET "done_at" = now(), "updated_at" = now(),
           "status" = CASE WHEN "status" IN ('pending', 'deciding') AND "expires_at" <= now() THEN 'expired' ELSE "status" END
         WHERE "workspace_id" = $1 AND "asked_by" = $2 AND "done_at" IS NULL
           AND ("status" IN ('approved', 'denied', 'expired') OR ("status" IN ('pending', 'deciding') AND "expires_at" <= now()))
           AND ($3 OR "id" = ANY($4::uuid[]))
         RETURNING "id"`,
        [workspace.id, actor.userId, Boolean(input.all), input.all ? [] : [...new Set(input.requestIds)].filter(isUuid)],
      ),
    );
    return { requestIds: rows.map((row) => row.id) };
  }

  private toView(row: RequestRow, viewerId: string, approver: boolean): InstructionsRequestView {
    const status = shownStatus(row.status, row.expires_at);
    // An owner's or admin's own request waits as one they can answer; once answered, it is an outcome.
    const kind = row.asked_by !== viewerId || (approver && status === 'pending') ? 'instructions_request' : 'instructions_outcome';
    const handledAt = kind === 'instructions_outcome' ? iso(row.done_at) : status === 'expired' ? iso(row.expires_at) : iso(row.decided_at);
    return {
      id: row.id,
      kind,
      scope: row.scope,
      team: row.team_id ? { id: row.team_id, name: row.team_name ?? '' } : null,
      diff: row.diff,
      reason: row.reason,
      asker: { person: { userId: row.asked_by, name: row.asker_name?.trim() || row.asker_email || 'Former member' }, agent: row.agent, device: row.device, runId: row.run_id },
      status,
      decidedBy: row.decided_by ? { userId: row.decided_by, name: row.decider_name ?? '' } : null,
      message: row.message,
      version: row.applied_version,
      createdAt: new Date(row.created_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(),
      handledAt,
      doneAt: iso(row.done_at),
    };
  }
}
