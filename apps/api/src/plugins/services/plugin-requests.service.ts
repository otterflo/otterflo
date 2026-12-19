import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound, rateLimited } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { groupOf } from '../lib/abilities.js';
import { providerName } from './plugin-accounts.service.js';
import { PluginsListService } from './plugins-list.service.js';

/** The most requests one person makes in a day, in every workspace. */
const PER_DAY = 20;
/** How long a request is kept (contracts/product-api.md, "Data retention"). */
const KEEP_DAYS = 90;

export type RequestStatus = 'open' | 'handled' | 'all';

export interface PluginRequestView {
  id: string;
  provider: string;
  providerName: string;
  group: string;
  requestedBy: { userId: string; name: string };
  createdAt: string;
  /** When the workspace connected a plugin of its provider after the request; null while none. */
  connectedAt: string | null;
  /** When the caller marked it done; null while they haven't. */
  doneAt: string | null;
  /** The team folder it is for, when the person named one. */
  team: { teamId: string; name: string } | null;
  /** Why they ask, at most 280 characters. */
  reason: string | null;
  /** When an owner or admin declined it: no longer open for anyone. */
  declinedAt: string | null;
  declinedBy: { userId: string; name: string } | null;
}

interface RequestRow {
  id: string;
  provider: string;
  requested_by: string;
  requester_name: string | null;
  created_at: Date;
  connected_at: Date | null;
  done_at: Date | null;
  team_id: string | null;
  team_name: string | null;
  reason: string | null;
  declined_at: Date | null;
  declined_by: string | null;
  decliner_name: string | null;
}

const viewOf = (row: RequestRow): PluginRequestView => ({
  id: row.id,
  provider: row.provider,
  providerName: providerName(row.provider),
  group: groupOf(row.provider),
  requestedBy: { userId: row.requested_by, name: row.requester_name ?? '' },
  createdAt: new Date(row.created_at).toISOString(),
  connectedAt: row.connected_at ? new Date(row.connected_at).toISOString() : null,
  doneAt: row.done_at ? new Date(row.done_at).toISOString() : null,
  team: row.team_id ? { teamId: row.team_id, name: row.team_name ?? '' } : null,
  reason: row.reason,
  declinedAt: row.declined_at ? new Date(row.declined_at).toISOString() : null,
  declinedBy: row.declined_by ? { userId: row.declined_by, name: row.decliner_name ?? '' } : null,
});

/** When the item left Needs you: marked done, its provider connected, or declined. */
const handledAt = (view: PluginRequestView): string | null => view.doneAt ?? view.connectedAt ?? view.declinedAt;

/** The most characters a request's reason keeps. */
export const REASON_MAX = 280;

/** A request still waits for someone: not declined, and nothing of its provider connected since. */
export const isOpenRequest = (view: Pick<PluginRequestView, 'connectedAt' | 'declinedAt'>): boolean => !view.connectedAt && !view.declinedAt;

/**
 * Asking an admin (contracts/plugins.md, "Asking an admin"): a member asks the workspace's owners
 * and admins to connect a provider they can't connect themselves, and each owner and admin gets the
 * Inbox's `plugin_request` item until they mark it done or a plugin of the provider is connected.
 */
@Injectable()
export class PluginRequestsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly list: PluginsListService,
  ) {}

  /**
   * `POST …/plugins/requests`: one open request per person and provider; asking again makes it new.
   * Every ask counts toward the person's 20 a day, asking again included, and asking again keeps each
   * owner's and admin's Done (contracts/plugins.md, "Asking an admin").
   */
  async request(actor: Actor, workspaceId: string, provider: string, options: { teamId?: string | null; reason?: string | null } = {}): Promise<PluginRequestView> {
    if (actor.apiKey) throw forbidden('Asking an admin needs a person signed in.');
    await this.access.membership(actor, workspaceId);
    const teamId = options.teamId ?? null;
    if (teamId) {
      const mine: unknown[] = isUuid(teamId)
        ? await this.db.query(
            `SELECT 1 FROM "teams" t WHERE t."id" = $1 AND t."workspace_id" = $2
               AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $3))`,
            [teamId, workspaceId, actor.userId],
          )
        : [];
      if (!mine.length) throw invalid('Pick a team folder you are in.', { field: 'teamId' });
    }
    const reason = options.reason?.trim() ? options.reason.trim() : null;
    if (reason && Array.from(reason).length > REASON_MAX) throw invalid(`Keep the reason under ${REASON_MAX} characters.`, { field: 'reason' });
    const { entries } = await this.list.catalog(actor, workspaceId);
    if (!entries.some((entry) => entry.provider === provider)) {
      throw invalid(`${providerName(provider)} isn't something this workspace can connect.`, { field: 'provider' });
    }
    const id = await this.db.transaction(async (tx) => {
      // One person's asks take turns, so two at once can't both take the last one of the day.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`plugin-requests:${actor.userId}`]);
      const today: Array<{ count: number }> = await tx.query(
        `SELECT COALESCE(sum(CASE WHEN cardinality("asks") = 0 THEN (CASE WHEN "created_at" > now() - interval '1 day' THEN 1 ELSE 0 END)
                                  ELSE (SELECT count(*) FROM unnest("asks") AS a("at") WHERE a."at" > now() - interval '1 day') END), 0)::int AS "count"
         FROM "plugin_requests" WHERE "requested_by" = $1`,
        [actor.userId],
      );
      if ((today[0]?.count ?? 0) >= PER_DAY) throw rateLimited(`You asked ${PER_DAY} times today. Try again tomorrow.`);
      // Asked again: made again now, its asks of the day kept; each owner's and admin's Done stays.
      const saved: Array<{ id: string }> = await tx.query(
        `INSERT INTO "plugin_requests" ("workspace_id", "provider", "requested_by", "asks", "team_id", "reason") VALUES ($1, $2, $3, ARRAY[now()], $4, $5)
         ON CONFLICT ("workspace_id", "provider", "requested_by") DO UPDATE SET "created_at" = now(),
           "asks" = ARRAY(SELECT a."at" FROM unnest("plugin_requests"."asks") AS a("at") WHERE a."at" > now() - interval '1 day') || now(),
           "team_id" = EXCLUDED."team_id", "reason" = EXCLUDED."reason", "declined_at" = NULL, "declined_by" = NULL
         RETURNING "id"`,
        [workspaceId, provider, actor.userId, teamId, reason],
      );
      return saved[0]!.id;
    });
    const rows = await this.rows(workspaceId, actor.userId, { ids: [id], includeOwn: true });
    return viewOf(rows[0]!);
  }

  /**
   * The requests of a workspace for one owner or admin, with when its provider was connected since
   * and their own done: others' requests only, kept 90 days.
   */
  private async rows(workspaceId: string, userId: string, options: { ids?: string[]; includeOwn?: boolean; provider?: string; onlyOwn?: boolean } = {}): Promise<RequestRow[]> {
    return this.db.query(
      `SELECT r."id", r."provider", r."requested_by", u."name" AS "requester_name", r."created_at", d."done_at",
              r."team_id", t."name" AS "team_name", r."reason", r."declined_at", r."declined_by", du."name" AS "decliner_name",
              (SELECT min(x."at") FROM (
                 SELECT a."created_at" AS "at" FROM "plugin_accounts" a WHERE a."workspace_id" = r."workspace_id" AND a."provider" = r."provider" AND a."status" <> 'disconnected'
                 UNION ALL SELECT g."created_at" FROM "github_installations" g WHERE r."provider" = 'github' AND g."workspace_id" = r."workspace_id"
                 UNION ALL SELECT s."created_at" FROM "sources" s WHERE s."workspace_id" = r."workspace_id" AND s."kind" = r."provider"
               ) x WHERE x."at" >= r."created_at") AS "connected_at"
         FROM "plugin_requests" r
         LEFT JOIN "users" u ON u."id" = r."requested_by"
         LEFT JOIN "plugin_request_dones" d ON d."request_id" = r."id" AND d."user_id" = $2
         LEFT JOIN "teams" t ON t."id" = r."team_id"
         LEFT JOIN "users" du ON du."id" = r."declined_by"
        WHERE r."workspace_id" = $1 AND r."created_at" > now() - make_interval(days => $3)
          AND ($4::uuid[] IS NULL OR r."id" = ANY($4::uuid[]))
          AND ($5 OR r."requested_by" <> $2)
          AND ($6::text IS NULL OR r."provider" = $6)
          AND (NOT $7 OR r."requested_by" = $2)
        ORDER BY r."created_at" DESC, r."id"`,
      [workspaceId, userId, KEEP_DAYS, options.ids ?? null, options.includeOwn ?? false, options.provider ?? null, options.onlyOwn ?? false],
    );
  }

  /** `GET …/inbox/plugin-requests`: for owners and admins, newest first; members get none. */
  async inbox(actor: Actor, workspaceId: string, query: { status?: RequestStatus; since?: string; limit?: number }): Promise<PluginRequestView[]> {
    const membership = await this.access.membership(actor, workspaceId);
    if (membership.role === 'member') return [];
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since).getTime() : null;
    const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 200);
    const views = (await this.rows(workspaceId, actor.userId)).map(viewOf).filter((view) => {
      const handled = handledAt(view);
      if (status === 'open' && handled) return false;
      if (status === 'handled' && !handled) return false;
      return since === null || new Date(handled ?? view.createdAt).getTime() >= since;
    });
    const at = (view: PluginRequestView) => handledAt(view) ?? view.createdAt;
    views.sort((a, b) => at(b).localeCompare(at(a)) || a.id.localeCompare(b.id));
    return views.slice(0, limit);
  }

  /** `POST …/inbox/plugin-requests/done`: marks the caller's items done, for them only. */
  async markDone(actor: Actor, workspaceId: string, input: { requestIds?: string[]; all?: boolean }): Promise<{ requestIds: string[] }> {
    await this.access.requireAdmin(actor, workspaceId, 'mark requests to connect plugins done');
    let ids: string[];
    if (input.all) {
      ids = (await this.inbox(actor, workspaceId, { status: 'open', limit: 200 })).map((view) => view.id);
    } else {
      if (!input.requestIds?.length) throw invalid('Send the requestIds to mark done, or all: true.');
      const asked = [...new Set(input.requestIds)].filter(isUuid);
      ids = asked.length ? (await this.rows(workspaceId, actor.userId, { ids: asked })).filter((row) => !row.done_at).map((row) => row.id) : [];
    }
    if (!ids.length) return { requestIds: [] };
    const done: Array<{ request_id: string }> = await this.db.query(
      `INSERT INTO "plugin_request_dones" ("request_id", "user_id") SELECT unnest($1::uuid[]), $2 ON CONFLICT DO NOTHING RETURNING "request_id"`,
      [ids, actor.userId],
    );
    return { requestIds: done.map((row) => row.request_id) };
  }

  /**
   * The requests Discover shows the caller (contracts/lookups.md, "Requests"): owners and admins see
   * everyone's, members their own; one provider's with `provider`. Newest first, kept 90 days.
   */
  async visible(actor: Actor, workspaceId: string, options: { provider?: string; manager: boolean }): Promise<PluginRequestView[]> {
    const rows = await this.rows(workspaceId, actor.userId, { includeOwn: true, provider: options.provider, onlyOwn: !options.manager });
    return rows.map(viewOf);
  }

  /** `POST …/plugins/requests/:requestId/decline` (owners and admins): no longer open for anyone. */
  async decline(actor: Actor, workspaceId: string, requestId: string): Promise<PluginRequestView> {
    await this.access.requireAdmin(actor, workspaceId, 'decline requests to connect plugins');
    if (actor.apiKey || actor.run || actor.connection) throw forbidden('Only a signed-in owner or admin declines a request.');
    const found = isUuid(requestId) ? await this.rows(workspaceId, actor.userId, { ids: [requestId], includeOwn: true }) : [];
    if (!found[0]) throw notFound('Request not found.');
    await this.db.query(
      `UPDATE "plugin_requests" SET "declined_at" = COALESCE("declined_at", now()), "declined_by" = COALESCE("declined_by", $3) WHERE "id" = $1 AND "workspace_id" = $2`,
      [requestId, workspaceId, actor.userId],
    );
    const rows = await this.rows(workspaceId, actor.userId, { ids: [requestId], includeOwn: true });
    return viewOf(rows[0]!);
  }
}
