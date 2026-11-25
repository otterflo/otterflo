import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { inboxUrl, workspaceUrl } from '../../common/lib/app-links.js';
import { conflict, forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { MailService } from '../../mail/services/mail.service.js';
import { MemberActivityService } from '../../members/services/member-activity.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { InboxJoinRequestDto, JoinRequestDto, ListJoinInboxQueryDto } from '../dto/workspace-addresses.dto.js';
import { JOIN_REQUEST_COLUMNS, JOIN_REQUEST_JOINS, type JoinRequestRow, toInboxJoinRequestDto, toJoinRequestDto } from '../lib/join-request-rows.js';
import {
  askAgainAt,
  dayOf,
  JOIN_REQUEST_TTL_MS,
  JOIN_REQUEST_WINDOW_MS,
  JOIN_REQUESTS_PER_DAY,
  joinInboxItem,
  joinRequestStatusAt,
  overDailyRequests,
} from '../lib/join-requests.js';
import { AddressRateLimited } from './address-rate-limit.service.js';
import { type AddressedWorkspace, WorkspaceAddressesService } from './workspace-addresses.service.js';

/** Whether a role string ("admin" or "admin,member") includes owner or admin. */
const ADMIN_ROLE = `string_to_array(replace(m."role", ' ', ''), ',') && ARRAY['owner', 'admin']`;
/** The most rows the Inbox query reads. */
const INBOX_ROWS = 500;

/**
 * Asking to join a workspace (contracts/product-api.md, "Asking to join"). Someone signed in who
 * opens a link to a workspace they aren't in asks; its owners and admins approve or deny the
 * request in their Inbox. Approving adds them as a member in General only, as joining by domain
 * does. A request never opens anything by itself.
 */
@Injectable()
export class JoinRequestsService {
  private readonly logger = new Logger(JoinRequestsService.name);
  private readonly webUrl: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly addresses: WorkspaceAddressesService,
    private readonly access: WorkspaceAccessService,
    private readonly mail: MailService,
    private readonly activity: MemberActivityService,
    @InjectEnv() env: Env,
  ) {
    this.webUrl = env.WEB_URL;
  }

  /**
   * Asks to join the workspace with this address (current or old). One pending request per person
   * and workspace: asking again answers it (`created: false`). 409 for a member, or within 7 days
   * of a denial; 429 past 10 new requests a day; 404 for an address no workspace has or had.
   */
  async ask(actor: Actor, slug: string): Promise<{ created: boolean; request: JoinRequestDto }> {
    if (actor.apiKey) throw forbidden('Ask to join a workspace signed in, not with an API key.');
    const result = await this.dataSource.transaction(async (tx) => {
      // One person's requests take turns, so the duplicate check and the day's limit hold.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`workspace-join-requests:${actor.userId}`]);
      const workspace = await this.addresses.find(slug, tx);
      if (!workspace) throw notFound('No workspace has this address.');
      const [member]: unknown[] = await tx.query(`SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspace.id, actor.userId]);
      if (member) throw conflict('You are in this workspace already.');
      // A pending request past its time no longer counts as pending.
      await tx.query(
        `UPDATE "workspace_join_requests" SET "status" = 'expired' WHERE "workspace_id" = $1 AND "user_id" = $2 AND "status" = 'pending' AND "expires_at" <= now()`,
        [workspace.id, actor.userId],
      );
      const [pending]: JoinRequestRow[] = await tx.query(
        `SELECT r.* FROM "workspace_join_requests" r WHERE r."workspace_id" = $1 AND r."user_id" = $2 AND r."status" = 'pending'`,
        [workspace.id, actor.userId],
      );
      if (pending) return { created: false, workspace, row: pending };
      const [denied]: Array<{ answered_at: Date | null }> = await tx.query(
        `SELECT max("answered_at") AS "answered_at" FROM "workspace_join_requests" WHERE "workspace_id" = $1 AND "user_id" = $2 AND "status" = 'denied'`,
        [workspace.id, actor.userId],
      );
      const again = askAgainAt(denied?.answered_at ?? null);
      if (again) {
        throw conflict(`Your request to join was denied on ${dayOf(denied!.answered_at!)}. You can ask again from ${dayOf(again)}.`);
      }
      await this.checkDailyLimit(tx, actor.userId);
      const [row]: JoinRequestRow[] = await tx.query(
        `INSERT INTO "workspace_join_requests" ("workspace_id", "user_id", "expires_at") VALUES ($1, $2, now() + ($3::bigint * interval '1 millisecond')) RETURNING *`,
        [workspace.id, actor.userId, JOIN_REQUEST_TTL_MS],
      );
      return { created: true, workspace, row: row! };
    });
    if (result.created) void this.tellAdmins(result.workspace, actor);
    return { created: result.created, request: toJoinRequestDto(result.row) };
  }

  /**
   * The workspace's `join_request` items for an owner or admin: pending requests, and the ones the
   * caller answered. Members get none. Newest first.
   */
  async inbox(actor: Actor, workspaceId: string, query: ListJoinInboxQueryDto = {}): Promise<InboxJoinRequestDto[]> {
    const { role } = await this.access.membership(actor, workspaceId);
    if (role === 'member') return [];
    const rows: JoinRequestRow[] = await this.dataSource.query(
      `SELECT ${JOIN_REQUEST_COLUMNS} FROM "workspace_join_requests" r ${JOIN_REQUEST_JOINS}
       WHERE r."workspace_id" = $1 AND (
         (r."status" = 'pending' AND r."expires_at" > now())
         OR (r."answered_by" = $2 AND r."status" IN ('approved', 'denied'))
       )
       ORDER BY coalesce(r."answered_at", r."created_at") DESC, r."id" DESC LIMIT ${INBOX_ROWS}`,
      [workspaceId, actor.userId],
    );
    const now = new Date();
    const since = query.since ? new Date(query.since) : null;
    const items: Array<{ dto: InboxJoinRequestDto; at: Date }> = [];
    for (const row of rows) {
      const status = joinRequestStatusAt({ status: row.status, expiresAt: row.expires_at }, now);
      const item = joinInboxItem(
        { status, createdAt: row.created_at, answeredAt: row.answered_at, answeredBy: row.answered_by },
        actor.userId,
        query.status ?? 'all',
        since,
      );
      if (item) items.push({ dto: toInboxJoinRequestDto(row, item.handledAt, now), at: item.at });
    }
    items.sort((a, b) => b.at.getTime() - a.at.getTime() || b.dto.request.id.localeCompare(a.dto.request.id));
    return items.slice(0, Math.min(Math.max(query.limit ?? 100, 1), 200)).map(({ dto }) => dto);
  }

  /**
   * Approves a pending request: the person becomes a member, in General only, and a removal's
   * domain join block on them is lifted, as an invitation does. Someone who became a member
   * meanwhile stays as they are; the request is still marked approved.
   */
  async approve(actor: Actor, workspaceId: string, requestId: string): Promise<InboxJoinRequestDto> {
    const { workspace } = await this.forAnswer(actor, workspaceId);
    const personId = await this.dataSource.transaction(async (tx) => {
      const row = await this.lockPending(tx, workspace.id, requestId);
      await tx.query(
        `INSERT INTO "workspace_members" ("workspace_id", "user_id", "role") VALUES ($1, $2, 'member')
         ON CONFLICT ("workspace_id", "user_id") DO NOTHING`,
        [workspace.id, row.user_id],
      );
      await tx.query(`DELETE FROM "workspace_join_blocks" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspace.id, row.user_id]);
      await tx.query(`UPDATE "workspace_join_requests" SET "status" = 'approved', "answered_by" = $2, "answered_at" = now() WHERE "id" = $1`, [
        requestId,
        actor.userId,
      ]);
      return row.user_id;
    });
    // Their first request in it counts at once, even if they were here before.
    this.activity.forget(workspace.id, personId);
    const answered = await this.answered(requestId);
    void this.tellPerson(workspace.id, answered);
    return answered;
  }

  /** Denies a pending request. They may ask again 7 days later. */
  async deny(actor: Actor, workspaceId: string, requestId: string): Promise<InboxJoinRequestDto> {
    const { workspace } = await this.forAnswer(actor, workspaceId);
    await this.dataSource.transaction(async (tx) => {
      await this.lockPending(tx, workspace.id, requestId);
      await tx.query(`UPDATE "workspace_join_requests" SET "status" = 'denied', "answered_by" = $2, "answered_at" = now() WHERE "id" = $1`, [
        requestId,
        actor.userId,
      ]);
    });
    return this.answered(requestId);
  }

  // --- helpers ---------------------------------------------------------------------------------

  /** An owner or admin of the workspace, signed in: 404 for anyone outside it, 403 for members and API keys. */
  private async forAnswer(actor: Actor, workspaceId: string) {
    const membership = await this.access.requireAdmin(actor, workspaceId, 'answer requests to join');
    if (actor.apiKey) throw forbidden('Answer requests to join signed in, not with an API key.');
    return membership;
  }

  /** The workspace's request, locked, while it is pending: 404 for another workspace's, 409 once answered or expired. */
  private async lockPending(tx: EntityManager, workspaceId: string, requestId: string): Promise<JoinRequestRow> {
    const missing = notFound('Request not found.');
    if (!isUuid(requestId)) throw missing;
    const [row]: JoinRequestRow[] = await tx.query(`SELECT * FROM "workspace_join_requests" WHERE "id" = $1 AND "workspace_id" = $2 FOR UPDATE`, [
      requestId,
      workspaceId,
    ]);
    if (!row) throw missing;
    const status = joinRequestStatusAt({ status: row.status, expiresAt: row.expires_at });
    if (status !== 'pending') throw conflict(`This request was ${status} already.`, { details: { status } });
    return row;
  }

  /** A request just answered by the caller, as their Inbox shows it. */
  private async answered(requestId: string): Promise<InboxJoinRequestDto> {
    const [row]: JoinRequestRow[] = await this.dataSource.query(`SELECT ${JOIN_REQUEST_COLUMNS} FROM "workspace_join_requests" r ${JOIN_REQUEST_JOINS} WHERE r."id" = $1`, [
      requestId,
    ]);
    return toInboxJoinRequestDto(row!, row!.answered_at);
  }

  /** 429 past the day's new requests, across workspaces. */
  private async checkDailyLimit(tx: EntityManager, userId: string): Promise<void> {
    const [row]: Array<{ count: number; oldest: Date | null }> = await tx.query(
      `SELECT count(*)::int AS "count", min("created_at") AS "oldest" FROM "workspace_join_requests"
       WHERE "user_id" = $1 AND "created_at" > now() - ($2::bigint * interval '1 millisecond')`,
      [userId, JOIN_REQUEST_WINDOW_MS],
    );
    const wait = overDailyRequests(row?.count ?? 0, row?.oldest ?? null);
    if (wait !== null) {
      throw new AddressRateLimited(`You have asked to join workspaces ${JOIN_REQUESTS_PER_DAY} times today. Try again tomorrow.`, wait);
    }
  }

  /** Emails each owner and admin a link to the workspace's Inbox. Never throws. */
  private async tellAdmins(workspace: AddressedWorkspace, actor: Actor): Promise<void> {
    try {
      const admins: Array<{ email: string }> = await this.dataSource.query(
        `SELECT u."email" FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id" WHERE m."workspace_id" = $1 AND ${ADMIN_ROLE}`,
        [workspace.id],
      );
      const url = inboxUrl(this.webUrl, workspace.slug);
      await Promise.all(
        admins.map((admin) =>
          this.mail.sendJoinRequest(admin.email, { personName: displayName(actor), personEmail: actor.email, workspaceName: workspace.name, url }),
        ),
      );
    } catch (error) {
      this.logger.warn(`Could not tell the owners and admins of ${workspace.id} about a request to join: ${String(error)}`);
    }
  }

  /** Emails the person a link to the workspace they were let into. Never throws. */
  private async tellPerson(workspaceId: string, answered: InboxJoinRequestDto): Promise<void> {
    try {
      const [workspace]: Array<{ name: string; slug: string }> = await this.dataSource.query(`SELECT "name", "slug" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
      if (!workspace) return;
      const { person } = answered.request;
      await this.mail.sendJoinApproved(person.email, { name: person.name, workspaceName: workspace.name, url: workspaceUrl(this.webUrl, workspace.slug) });
    } catch (error) {
      this.logger.warn(`Could not tell someone their request to join ${workspaceId} was approved: ${String(error)}`);
    }
  }
}
