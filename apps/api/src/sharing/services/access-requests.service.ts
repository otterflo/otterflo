import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import type { ChatMemberAccess } from '../../chats/entities/chat-member.entity.js';
import type { Chat } from '../../chats/entities/chat.entity.js';
import { AppError, conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type {
  AccessInboxFilter,
  AccessRequestDto,
  ApproveAccessRequestDto,
  CreateAccessRequestDto,
  DenyAccessRequestDto,
  InboxAccessRequestDto,
  ListAccessInboxQueryDto,
  MarkAccessDoneDto,
  MarkAccessDoneResultDto,
} from '../dto/access-requests.dto.js';
import {
  ACCESS_REQUEST_TTL_MS,
  type AccessRequestStatus,
    askFrom,
  canAnswer,
  canRequestAccess,
  grantFor,
  overLimit,
  RATE_LIMITS,
  requestable,
  statusAt,
  storedNote,
} from '../lib/access-requests.js';
import { type ChatAccess, ChatReadersService } from './chat-readers.service.js';

/** 429 with the seconds to wait, which the controller sends as `Retry-After`. */
export class AccessRequestRateLimited extends AppError {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super('rate_limited', message, 429);
  }
}

/** A request as read with its people's names. */
interface RequestRow {
  id: string;
  chat_id: string;
  workspace_id: string;
  requester_id: string;
  access: ChatMemberAccess;
  note: string | null;
  status: AccessRequestStatus;
  created_at: Date;
  expires_at: Date;
  answered_by: string | null;
  answered_at: Date | null;
  granted_access: ChatMemberAccess | null;
  answer_note: string | null;
  done_at: Date | null;
  requester_name: string | null;
  requester_email: string | null;
  requester_image: string | null;
  answerer_name: string | null;
  answerer_email: string | null;
}

/** A request with its chat, for the Inbox. */
interface InboxRow extends RequestRow {
  chat_title: string | null;
  creator_id: string;
  creator_name: string | null;
  creator_email: string | null;
}

const REQUEST_COLUMNS = `r.*, u."name" AS "requester_name", u."email" AS "requester_email", u."image" AS "requester_image",
  a."name" AS "answerer_name", a."email" AS "answerer_email"`;
const REQUEST_JOINS = `JOIN "users" u ON u."id" = r."requester_id" LEFT JOIN "users" a ON a."id" = r."answered_by"`;
const INBOX_COLUMNS = `${REQUEST_COLUMNS}, c."title" AS "chat_title", c."created_by" AS "creator_id", cu."name" AS "creator_name", cu."email" AS "creator_email"`;
// A deleted chat's requests are deleted with it; the filter keeps one out of the Inbox meanwhile (contracts/product-api.md, "Pin, archive and delete").
const INBOX_JOINS = `JOIN "chats" c ON c."id" = r."chat_id" AND c."deleted_at" IS NULL ${REQUEST_JOINS} LEFT JOIN "users" cu ON cu."id" = c."created_by"`;
/** Whether a role string ("admin" or "admin,member") includes owner or admin. */
const ADMIN_ROLE = `string_to_array(replace("role", ' ', ''), ',') && ARRAY['owner', 'admin']`;
/** The most rows each Inbox query reads. */
const INBOX_ROWS = 500;

const personName = (value: string | null, email: string | null) => displayName({ name: value ?? '', email: email ?? '' });

function toRequestDto(row: RequestRow, now = new Date()): AccessRequestDto {
  return {
    id: row.id,
    chatId: row.chat_id,
    requester: { userId: row.requester_id, name: personName(row.requester_name, row.requester_email), image: row.requester_image },
    access: row.access,
    note: row.note,
    status: statusAt({ status: row.status, expiresAt: row.expires_at }, now),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    answeredBy: row.answered_by ? { userId: row.answered_by, name: personName(row.answerer_name, row.answerer_email) } : null,
    answeredAt: row.answered_at,
    grantedAccess: row.granted_access,
    answerNote: row.answer_note,
  };
}

/** Rows from `UPDATE … RETURNING`: TypeORM's driver answers `[rows, count]`. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

/**
 * Requests for access to a chat (contracts/chat-sharing.md, "Requesting access"). A member of the
 * workspace without access asks for `view` or `reply`; the chat's creator answers, or its
 * workspace's owners and admins once the creator has left. Who answers is worked out each time,
 * never stored, so a request follows the creator out of the workspace.
 */
@Injectable()
export class AccessRequestsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly readers: ChatReadersService,
    private readonly access: WorkspaceAccessService,
  ) {}

  // --- the 403 ---------------------------------------------------------------------------------

  /**
   * The `403` for a member of the workspace the chat isn't shared with: whom to ask, whether they
   * can ask now, and their open request. Nothing else about the chat.
   */
  async notShared(chat: Chat, actor: Actor): Promise<AppError> {
    const { creator, from, details } = await this.forbiddenDetails(chat, actor, null);
    const message =
      from === 'creator'
        ? `${creator || 'Its creator'} hasn't shared this chat with you. Ask them to share it.`
        : `${creator || 'Its creator'} started this chat and has left the workspace. Ask an owner or admin for access.`;
    return new AppError('forbidden', message, 403, { details });
  }

  /** The `403` for a member with `view` who posts: the same details, for reply access. */
  async cannotReply(chat: Chat, actor: Actor): Promise<AppError> {
    const { from, details } = await this.forbiddenDetails(chat, actor, 'view');
    const whom = from === 'creator' ? 'its creator' : 'an owner or admin';
    return new AppError('forbidden', `You can read this chat, not reply in it. Ask ${whom} for reply access.`, 403, { details });
  }

  private async forbiddenDetails(chat: Chat, actor: Actor, current: ChatAccess | null) {
    const [presence, open] = await Promise.all([this.presence(chat, actor.userId), this.openRequest(chat.id, actor.userId)]);
    const from = askFrom(presence.creatorHere);
    return {
      creator: presence.creatorName,
      from,
      details: {
        creator: { userId: chat.createdBy, name: presence.creatorName },
        askFrom: from,
        canRequestAccess: canRequestAccess({
          apiKey: !!actor.apiKey,
          current,
          hasOpenRequest: !!open,
          someoneCanAnswer: presence.creatorHere || presence.otherAdmins,
        }),
        request: open,
      },
    };
  }

  // --- requests --------------------------------------------------------------------------------

  /**
   * Asks for access to a chat: a member of its workspace who lacks `input.access`. One open
   * request per person per chat (409 with it), within the rate limits (429).
   */
  async create(actor: Actor, chatId: string, input: CreateAccessRequestDto): Promise<AccessRequestDto> {
    const { chat, current } = await this.chatFor(actor, chatId);
    if (actor.apiKey) throw forbidden('Ask for access to a chat signed in, not with an API key.');
    if (!requestable(current).includes(input.access)) throw invalid(alreadyHas(current));
    const presence = await this.presence(chat, actor.userId);
    if (!presence.creatorHere && !presence.otherAdmins) {
      throw invalid("Nobody can answer a request for this chat: its creator has left the workspace, and there's no other owner or admin.");
    }
    const id = await this.dataSource.transaction(async (tx) => {
      // One person's requests take turns, so the duplicate check and the rate limits hold.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat-access-requests:${actor.userId}`]);
      // An open request past its time no longer counts as open.
      await tx.query(
        `UPDATE "chat_access_requests" SET "status" = 'expired' WHERE "chat_id" = $1 AND "requester_id" = $2 AND "status" = 'open' AND "expires_at" <= now()`,
        [chat.id, actor.userId],
      );
      const open = await this.openRequest(chat.id, actor.userId, tx);
      if (open) {
        throw conflict('You have asked for access to this chat already. Withdraw that request to ask for other access.', { details: { request: open } });
      }
      await this.checkRateLimits(tx, chat.id, actor.userId);
      const rows: Array<{ id: string }> = await tx.query(
        `INSERT INTO "chat_access_requests" ("chat_id", "workspace_id", "requester_id", "access", "note", "expires_at")
         VALUES ($1, $2, $3, $4, $5, now() + ($6::bigint * interval '1 millisecond')) RETURNING "id"`,
        [chat.id, chat.workspaceId, actor.userId, input.access, storedNote(input.note), ACCESS_REQUEST_TTL_MS],
      );
      return rows[0]!.id;
    });
    return toRequestDto((await this.rowById(id))!);
  }

  /**
   * Approves a request: shares the chat with the requester at the requested access or the lower
   * one chosen (400 for more), never lowering access they already have.
   */
  async approve(actor: Actor, chatId: string, requestId: string, input: ApproveAccessRequestDto): Promise<AccessRequestDto> {
    const { chat } = await this.forAnswer(actor, chatId, requestId);
    await this.dataSource.transaction(async (tx) => {
      const request = await this.lockOpen(tx, requestId);
      const granted = grantFor(request.access, input.access);
      if (!granted) throw invalid(`They asked to ${request.access}: an approval can give that or less, not ${input.access}.`);
      // As PUT …/members does, except that access they have already is never lowered.
      await tx.query(
        `INSERT INTO "chat_members" ("chat_id", "user_id", "workspace_id", "access", "added_by") VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("chat_id", "user_id") DO UPDATE SET "access" = CASE WHEN "chat_members"."access" = 'reply' THEN 'reply' ELSE EXCLUDED."access" END`,
        [chat.id, request.requester_id, chat.workspaceId, granted, actor.userId],
      );
      await tx.query(
        `UPDATE "chat_access_requests" SET "status" = 'approved', "granted_access" = $2, "answered_by" = $3, "answered_at" = now() WHERE "id" = $1`,
        [requestId, granted, actor.userId],
      );
    });
    return toRequestDto((await this.rowById(requestId))!);
  }

  /** Denies a request. The requester gets an `access_denied` item in their Inbox. */
  async deny(actor: Actor, chatId: string, requestId: string, input: DenyAccessRequestDto): Promise<AccessRequestDto> {
    await this.forAnswer(actor, chatId, requestId);
    await this.dataSource.transaction(async (tx) => {
      await this.lockOpen(tx, requestId);
      await tx.query(
        `UPDATE "chat_access_requests" SET "status" = 'denied', "answer_note" = $2, "answered_by" = $3, "answered_at" = now() WHERE "id" = $1`,
        [requestId, storedNote(input.note), actor.userId],
      );
    });
    return toRequestDto((await this.rowById(requestId))!);
  }

  /** The requester takes their request back. Done already: nothing changes. Answered or expired: 409. */
  async withdraw(actor: Actor, chatId: string, requestId: string): Promise<void> {
    const { chat } = await this.chatFor(actor, chatId);
    const row = await this.rowOnChat(chat.id, requestId);
    if (actor.apiKey) throw forbidden('Withdraw a request signed in, not with an API key.');
    if (row.requester_id !== actor.userId) throw forbidden('Only the person who asked can withdraw a request.');
    await this.dataSource.transaction(async (tx) => {
      const [locked]: RequestRow[] = await tx.query(`SELECT * FROM "chat_access_requests" WHERE "id" = $1 FOR UPDATE`, [requestId]);
      if (!locked || locked.status === 'withdrawn') return;
      const status = statusAt({ status: locked.status, expiresAt: locked.expires_at });
      if (status !== 'open') throw conflict(`This request was ${status} already.`, { details: { status } });
      await tx.query(`UPDATE "chat_access_requests" SET "status" = 'withdrawn', "answered_at" = now() WHERE "id" = $1`, [requestId]);
    });
  }

  /**
   * After the creator shares the chat (PUT …/members): open requests the new access covers are
   * approved, by them, at the access asked for.
   */
  async settle(chat: Pick<Chat, 'id'>, people: Array<{ userId: string; access: ChatMemberAccess }>, answeredBy: string): Promise<void> {
    if (!people.length) return;
    await this.dataSource.query(
      `UPDATE "chat_access_requests" r SET "status" = 'approved', "granted_access" = r."access", "answered_by" = $4, "answered_at" = now()
       FROM unnest($2::uuid[], $3::text[]) AS p("user_id", "access")
       WHERE r."chat_id" = $1 AND r."requester_id" = p."user_id" AND r."status" = 'open' AND r."expires_at" > now()
         AND (p."access" = 'reply' OR r."access" = 'view')`,
      [chat.id, people.map((person) => person.userId), people.map((person) => person.access), answeredBy],
    );
  }

  // --- the Inbox -------------------------------------------------------------------------------

  /**
   * The caller's `access_request` items (requests they answer for, open or answered by them) and
   * `access_denied` items (their requests that were denied), newest first.
   */
  async inbox(actor: Actor, workspaceId: string, query: ListAccessInboxQueryDto = {}): Promise<InboxAccessRequestDto[]> {
    const { role } = await this.access.membership(actor, workspaceId);
    const filter: AccessInboxFilter = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const isAdmin = role === 'owner' || role === 'admin';
    const [asked, denied] = (await Promise.all([
      this.dataSource.query(
        `SELECT ${INBOX_COLUMNS}, (cm."user_id" IS NOT NULL) AS "creator_here"
         FROM "chat_access_requests" r ${INBOX_JOINS}
         LEFT JOIN "workspace_members" cm ON cm."workspace_id" = c."workspace_id" AND cm."user_id" = c."created_by"
         WHERE r."workspace_id" = $1 AND r."requester_id" <> $2 AND (
           (r."status" = 'open' AND r."expires_at" > now() AND ((cm."user_id" IS NOT NULL AND c."created_by" = $2) OR (cm."user_id" IS NULL AND $3::boolean)))
           OR (r."answered_by" = $2 AND r."status" IN ('approved', 'denied'))
         )
         ORDER BY coalesce(r."answered_at", r."created_at") DESC, r."id" DESC LIMIT ${INBOX_ROWS}`,
        [workspaceId, actor.userId, isAdmin],
      ),
      this.dataSource.query(
        `SELECT ${INBOX_COLUMNS} FROM "chat_access_requests" r ${INBOX_JOINS}
         WHERE r."workspace_id" = $1 AND r."requester_id" = $2 AND r."status" = 'denied'
         ORDER BY r."answered_at" DESC, r."id" DESC LIMIT ${INBOX_ROWS}`,
        [workspaceId, actor.userId],
      ),
    ])) as [Array<InboxRow & { creator_here: boolean }>, InboxRow[]];
    const now = new Date();
    const items = [
      ...asked.map((row) => {
        const answered = row.status !== 'open';
        return {
          item: this.toInboxDto('access_request', row, row.creator_id === actor.userId && row.creator_here, answered ? row.answered_at : null, now),
          openAt: row.created_at,
        };
      }),
      ...denied.map((row) => ({ item: this.toInboxDto('access_denied', row, false, row.done_at, now), openAt: row.answered_at! })),
    ].filter(({ item, openAt }) => {
      if (filter === 'open' && item.handledAt) return false;
      if (filter === 'handled' && !item.handledAt) return false;
      return !since || (item.handledAt ?? openAt) >= since;
    });
    const at = ({ item, openAt }: { item: InboxAccessRequestDto; openAt: Date }) => (item.handledAt ?? openAt).getTime();
    items.sort((a, b) => at(b) - at(a) || b.item.request.id.localeCompare(a.item.request.id));
    return items.slice(0, Math.min(Math.max(query.limit ?? 100, 1), 200)).map(({ item }) => item);
  }

  /** Marks the caller's denials done: those named, or with `all` every one still open. */
  async markDone(actor: Actor, workspaceId: string, input: MarkAccessDoneDto): Promise<MarkAccessDoneResultDto> {
    await this.access.membership(actor, workspaceId);
    if (!input.all && !input.requestIds?.length) throw invalid('Send the requestIds of the denials to mark done, or all: true.');
    const rows = returned<{ id: string }>(
      await this.dataSource.query(
        `UPDATE "chat_access_requests" SET "done_at" = now()
         WHERE "workspace_id" = $1 AND "requester_id" = $2 AND "status" = 'denied' AND "done_at" IS NULL AND ($3::boolean OR "id" = ANY($4::uuid[]))
         RETURNING "id"`,
        [workspaceId, actor.userId, !!input.all, [...new Set(input.requestIds ?? [])]],
      ),
    );
    return { requestIds: rows.map((row) => row.id) };
  }

  // --- helpers ---------------------------------------------------------------------------------

  private toInboxDto(kind: InboxAccessRequestDto['kind'], row: InboxRow, showTitle: boolean, handledAt: Date | null, now: Date): InboxAccessRequestDto {
    return {
      kind,
      request: toRequestDto(row, now),
      chat: { id: row.chat_id, title: showTitle ? row.chat_title : null, creator: { userId: row.creator_id, name: personName(row.creator_name, row.creator_email) } },
      handledAt,
    };
  }

  /**
   * The chat and the caller's access to it, in a workspace they belong to: 404 when there is no
   * such chat or they aren't in its workspace, as every chat endpoint answers.
   */
  private async chatFor(actor: Actor, chatId: string): Promise<{ chat: Chat; current: ChatAccess | null; role: WorkspaceRole }> {
    const found = await this.readers.find(chatId, actor.userId);
    if (!found) throw notFound('Chat not found.');
    const membership = await this.access.membership(actor, found.chat.workspaceId).catch(() => {
      throw notFound('Chat not found.');
    });
    return { chat: found.chat, current: found.access, role: membership.role };
  }

  /** The chat and the request, for someone who may answer it: 404, then 403 for an API key or anyone else. */
  private async forAnswer(actor: Actor, chatId: string, requestId: string): Promise<{ chat: Chat; row: RequestRow }> {
    const { chat, role } = await this.chatFor(actor, chatId);
    const row = await this.rowOnChat(chat.id, requestId);
    if (actor.apiKey) throw forbidden('Answer requests for access signed in, not with an API key.');
    const presence = await this.presence(chat, actor.userId);
    const allowed = canAnswer({
      callerId: actor.userId,
      callerRole: role,
      creatorId: chat.createdBy,
      creatorIsMember: presence.creatorHere,
      requesterId: row.requester_id,
    });
    if (!allowed) {
      if (row.requester_id === actor.userId) throw forbidden("You can't answer your own request.");
      throw forbidden(presence.creatorHere ? "Only the chat's creator can answer this request." : 'Only owners and admins can answer this request.');
    }
    return { chat, row };
  }

  /** The request, locked, while it is open: 409 once answered, withdrawn or expired. */
  private async lockOpen(tx: EntityManager, requestId: string): Promise<RequestRow> {
    const [row]: RequestRow[] = await tx.query(`SELECT * FROM "chat_access_requests" WHERE "id" = $1 FOR UPDATE`, [requestId]);
    if (!row) throw notFound('Request not found.');
    const status = statusAt({ status: row.status, expiresAt: row.expires_at });
    if (status !== 'open') throw conflict(`This request was ${status} already.`, { details: { status } });
    return row;
  }

  /** Whether the chat's creator is still in its workspace, their name, and whether another owner or admin is. */
  private async presence(chat: Chat, callerId: string): Promise<{ creatorHere: boolean; otherAdmins: boolean; creatorName: string }> {
    const [row]: Array<{ name: string | null; email: string | null; creator_here: boolean; admins_here: boolean }> = await this.dataSource.query(
      `SELECT u."name", u."email",
         EXISTS (SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2) AS "creator_here",
         EXISTS (SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" <> $3 AND ${ADMIN_ROLE}) AS "admins_here"
       FROM (SELECT 1) AS "one" LEFT JOIN "users" u ON u."id" = $2`,
      [chat.workspaceId, chat.createdBy, callerId],
    );
    return {
      creatorHere: !!row?.creator_here,
      otherAdmins: !!row?.admins_here,
      creatorName: row ? personName(row.name, row.email) : '',
    };
  }

  /** A person's open request on a chat, or null. */
  private async openRequest(chatId: string, userId: string, tx: EntityManager | DataSource = this.dataSource): Promise<AccessRequestDto | null> {
    const [row]: RequestRow[] = await tx.query(
      `SELECT ${REQUEST_COLUMNS} FROM "chat_access_requests" r ${REQUEST_JOINS}
       WHERE r."chat_id" = $1 AND r."requester_id" = $2 AND r."status" = 'open' AND r."expires_at" > now()`,
      [chatId, userId],
    );
    return row ? toRequestDto(row) : null;
  }

  private async rowById(requestId: string): Promise<RequestRow | null> {
    const [row]: RequestRow[] = await this.dataSource.query(`SELECT ${REQUEST_COLUMNS} FROM "chat_access_requests" r ${REQUEST_JOINS} WHERE r."id" = $1`, [requestId]);
    return row ?? null;
  }

  /** A request on this chat, or 404. */
  private async rowOnChat(chatId: string, requestId: string): Promise<RequestRow> {
    const row = isUuid(requestId) ? await this.rowById(requestId) : null;
    if (!row || row.chat_id !== chatId) throw notFound('Request not found.');
    return row;
  }

  /** 429 when the person is over a limit: requests an hour across chats, or a day on this chat. */
  private async checkRateLimits(tx: EntityManager, chatId: string, userId: string): Promise<void> {
    const [row]: Array<{ person_count: number; person_oldest: Date | null; chat_count: number; chat_oldest: Date | null }> = await tx.query(
      `SELECT
         count(*) FILTER (WHERE "created_at" > now() - ($2::bigint * interval '1 millisecond'))::int AS "person_count",
         min("created_at") FILTER (WHERE "created_at" > now() - ($2::bigint * interval '1 millisecond')) AS "person_oldest",
         count(*) FILTER (WHERE "chat_id" = $4 AND "created_at" > now() - ($3::bigint * interval '1 millisecond'))::int AS "chat_count",
         min("created_at") FILTER (WHERE "chat_id" = $4 AND "created_at" > now() - ($3::bigint * interval '1 millisecond')) AS "chat_oldest"
       FROM "chat_access_requests" WHERE "requester_id" = $1`,
      [userId, RATE_LIMITS.person.windowMs, RATE_LIMITS.chat.windowMs, chatId],
    );
    const over = overLimit({
      person: { count: row?.person_count ?? 0, oldest: row?.person_oldest ?? null },
      chat: { count: row?.chat_count ?? 0, oldest: row?.chat_oldest ?? null },
    });
    if (over) throw new AccessRequestRateLimited(over.message, over.retryAfterSeconds);
  }
}

/** Why someone can't ask for an access: they have it already. */
function alreadyHas(current: ChatAccess | null): string {
  if (current === 'owner') return 'This chat is yours already.';
  if (current === 'reply') return 'You can read and reply in this chat already.';
  return 'You can read this chat already. Ask for reply access to post in it.';
}
