import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { WaitingRuns } from '../../runs/services/waiting-runs.js';
import { attachmentFor, hiddenBy, messageRoots, messageUses, type Reader, type TeamRoot } from '../../sharing/lib/hidden-parts.js';
import { PLUGIN_USE_REF, type PluginReader } from '../../sharing/lib/plugin-uses.js';
import { startedByOf } from '../../routines/lib/plugin-triggers.js';
import { hiddenUses, type SourceFacts, type SourceReader, type SourceUse, usesOfKeys } from '../../sharing/lib/source-uses.js';
import { AccessRequestsService } from '../../sharing/services/access-requests.service.js';
import { type ChatAccess, ChatReadersService } from '../../sharing/services/chat-readers.service.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { User } from '../../users/entities/user.entity.js';
import { SessionsService } from '../../sessions/services/sessions.service.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import {
  type ChatDto,
  type ChatMembersDto,
  type CreateMessageDto,
  type ListMessagesQueryDto,
  MESSAGES_PAGE,
  type MessageDto,
  type ShareChatPersonDto,
  type ShareCheckResultDto,
} from '../dto/chats.dto.js';
import type { DeleteChatFacts } from '../../mcp/lib/approval-text.js';
import { canDeleteChat, PIN_LIMIT, PIN_LIMIT_MESSAGE } from '../lib/chat-marks.js';
import { ChatMark } from '../entities/chat-mark.entity.js';
import { ChatMember } from '../entities/chat-member.entity.js';
import { ChatMessage, type MessageAttachment } from '../entities/chat-message.entity.js';
import { Chat } from '../entities/chat.entity.js';
import { ChatFilesService } from './chat-files.service.js';

/** A page of a chat's messages, oldest first. `hasMore`: older messages remain (page back with `before`). */
export interface MessagesPage {
  messages: MessageDto[];
  hasMore: boolean;
}

/** How a chat looks to one caller: their access, its members, and their own marks on it. */
type ChatView = Pick<ChatDto, 'access' | 'memberCount' | 'pinned' | 'archived' | 'canDelete'>;

const toChatDto = (chat: Chat, view: ChatView, activeRun: ChatDto['activeRun'] = null): ChatDto => ({
  id: chat.id,
  workspaceId: chat.workspaceId,
  title: chat.title,
  createdBy: chat.createdBy,
  agentId: chat.agentId,
  createdAt: chat.createdAt,
  updatedAt: chat.updatedAt,
  activeRun,
  access: view.access,
  memberCount: view.memberCount,
  pinned: view.pinned,
  archived: view.archived,
  canDelete: view.canDelete,
});

/** The most chats a list holds besides the pinned ones. */
const LIST_LIMIT = 500;



/** A message as stored, before any part of it is hidden from the reader. */
const toMessageDto = (message: ChatMessage): MessageDto => ({
  id: message.id,
  chatId: message.chatId,
  role: message.role,
  content: message.content,
  attachments: (message.attachments ?? []).map(({ nodeId, chatFile, myFile }) => (chatFile ? { nodeId, chatFile } : myFile ? { nodeId, myFile } : { nodeId })),
  author: { userId: message.authorUserId, agent: message.authorAgent, name: message.authorName },
  runId: message.runId ?? null,
  // Posts and the session (contracts/agent-runs.md): an agent's message saved the old way is `legacy`.
  source: message.role === 'assistant' ? (message.source ?? 'legacy') : null,
  model: message.model ? { provider: message.model.provider, id: message.model.id } : null,
  createdAt: message.createdAt,
});

/** A person signed in (a session), not an API key, a run or a connected agent: only they reach their own My files. */
const isSignedIn = (actor: Actor): boolean => !actor.apiKey && !actor.run && !actor.connection;

/**
 * Chats and their messages. A message starts an agent run when it names an agent, or when the
 * chat (or else the workspace) has one; the agent's replies are saved as the run goes.
 *
 * A chat is its creator's, who can share it with members of its workspace to view or to reply
 * (contracts/chat-sharing.md). Everyone who reads it sees it as their access says: an agent's
 * message whose run used a folder they can't open, and an attachment in such a folder, are
 * hidden from them, worked out each time they read.
 */
@Injectable()
export class ChatsService {
  private readonly logger = new Logger(ChatsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Chat) private readonly chats: Repository<Chat>,
    @InjectRepository(ChatMessage) private readonly messages: Repository<ChatMessage>,
    @InjectRepository(ChatMember) private readonly members: Repository<ChatMember>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly access: WorkspaceAccessService,
    private readonly runs: RunsService,
    private readonly agentSettings: AgentSettingsService,
    private readonly readers: ChatReadersService,
    private readonly shareRoots: ShareRootsService,
    private readonly accessRequests: AccessRequestsService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly searchIndex: SearchIndexService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly myFiles: MyFilesService,
    private readonly sessions: SessionsService,
    private readonly chatFiles: ChatFilesService,
    // A message to a lead waiting for the agents it started wakes it (contracts/agent-swarms.md, "Waiting and waking").
    private readonly waitingRuns: WaitingRuns,
  ) {}

  /**
   * The caller's chats in a workspace, theirs and those shared with them, most recently active
   * first. With `file`, only those with a message that attached the file or a run that changed it
   * (the Files side panel's "This file", W92).
   */
  async list(actor: Actor, workspaceId: string, options: { file?: { nodeId: string; path?: string }; archived?: boolean } = {}): Promise<ChatDto[]> {
    const { role } = await this.access.membership(actor, workspaceId);
    const shared = await this.members.find({ where: { workspaceId, userId: actor.userId }, select: { chatId: true, access: true } });
    const sharedAccess = new Map(shared.map((member) => [member.chatId, member.access]));
    // Pinned ones first, newest pin first, and always listed; then the rest by when they were last
    // active. Archived ones only when asked for, most recently archived first. Deleted chats never.
    const query = this.chats
      .createQueryBuilder('c')
      .leftJoin(ChatMark, 'k', 'k.chat_id = c.id AND k.user_id = :userId', { userId: actor.userId })
      .addSelect('k.pinned_at', 'mark_pinned_at')
      .addSelect('k.archived_at', 'mark_archived_at')
      .where('c.workspace_id = :workspaceId AND c.deleted_at IS NULL', { workspaceId })
      .andWhere(shared.length ? '(c.created_by = :userId OR c.id IN (:...sharedIds))' : 'c.created_by = :userId', {
        userId: actor.userId,
        sharedIds: [...sharedAccess.keys()],
      });
    if (options.archived) {
      query.andWhere('k.archived_at IS NOT NULL').orderBy('k.archived_at', 'DESC').addOrderBy('c.updated_at', 'DESC').limit(LIST_LIMIT);
    } else {
      query
        .andWhere('k.archived_at IS NULL')
        .orderBy('k.pinned_at', 'DESC', 'NULLS LAST')
        .addOrderBy('c.updated_at', 'DESC')
        .addOrderBy('c.created_at', 'DESC')
        .limit(LIST_LIMIT + PIN_LIMIT);
    }
    const { entities, raw } = await query.getRawAndEntities<{ c_id: string; mark_pinned_at: Date | null; mark_archived_at: Date | null }>();
    const marks = new Map(raw.map((row) => [row.c_id, { pinned: row.mark_pinned_at != null, archived: row.mark_archived_at != null }]));
    // At most LIST_LIMIT besides the pinned ones (a person has at most PIN_LIMIT of those).
    const pinnedCount = entities.filter((chat) => marks.get(chat.id)?.pinned).length;
    const chats = options.archived ? entities : entities.slice(0, pinnedCount + LIST_LIMIT);
    const used = options.file ? await this.chatsUsingFile(chats.map((chat) => chat.id), options.file) : null;
    const listed = used ? chats.filter((chat) => used.has(chat.id)) : chats;
    const ids = listed.map((chat) => chat.id);
    const [active, counts] = await Promise.all([this.runs.activeInChats(ids), this.memberCounts(ids)]);
    return listed.map((chat) => {
      const access: ChatAccess = chat.createdBy === actor.userId ? 'owner' : (sharedAccess.get(chat.id) ?? 'view');
      const mark = marks.get(chat.id);
      return toChatDto(
        chat,
        { access, memberCount: counts.get(chat.id) ?? 0, pinned: mark?.pinned ?? false, archived: mark?.archived ?? false, canDelete: canDeleteChat(access, role) },
        active.get(chat.id) ?? null,
      );
    });
  }

  /** Of these chats, the ones that attached the file in a message or changed it in a run. */
  private async chatsUsingFile(chatIds: string[], file: { nodeId: string; path?: string }): Promise<Set<string>> {
    if (chatIds.length === 0) return new Set();
    const rows: Array<{ chat_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT "chat_id" FROM "chat_messages"
        WHERE "chat_id" = ANY($1::uuid[]) AND "attachments" @> jsonb_build_array(jsonb_build_object('nodeId', $2::text))
       UNION
       SELECT DISTINCT "chat_id" FROM "runs"
        WHERE "chat_id" = ANY($1::uuid[]) AND $3::text IS NOT NULL AND "changed_files" ? $3::text`,
      [chatIds, file.nodeId, file.path ?? null],
    );
    return new Set(rows.map((row) => row.chat_id));
  }

  async create(actor: Actor, workspaceId: string, title?: string): Promise<ChatDto> {
    await this.access.membership(actor, workspaceId);
    const chat = await this.chats.save(this.chats.create({ workspaceId, createdBy: actor.userId, title: title ?? null }));
    this.searchIndex.chatChanged(chat.id);
    return toChatDto(chat, { access: 'owner', memberCount: 0, pinned: false, archived: false, canDelete: true });
  }

  async get(actor: Actor, chatId: string): Promise<ChatDto> {
    const { chat, access, role } = await this.find(actor, chatId);
    return this.view(chat, access, actor.userId, role);
  }

  /** Renames a chat; null clears its title. Only its creator can. Its place in the list stays. */
  async rename(actor: Actor, chatId: string, title: string | null): Promise<ChatDto> {
    const { chat, access, role } = await this.find(actor, chatId);
    if (access !== 'owner') throw forbidden("Only the chat's creator can rename it.");
    // Not through the entity: `updatedAt` moves with messages only.
    await this.dataSource.query(`UPDATE "chats" SET "title" = $2 WHERE "id" = $1`, [chat.id, title]);
    chat.title = title;
    this.searchIndex.chatChanged(chat.id);
    return this.view(chat, access, actor.userId, role);
  }

  // --- pin, archive and delete (contracts/product-api.md, "Pin, archive and delete") --------------

  /**
   * Pins the chat for the caller (anyone who reads it): it sits at the top of their lists, newest
   * pin first. Pinned already: nothing changes. Past PIN_LIMIT pins: 409. It also brings an
   * archived chat back: a chat is pinned, archived or neither.
   */
  async pin(actor: Actor, chatId: string): Promise<ChatDto> {
    const { chat, access, role } = await this.findForMarks(actor, chatId);
    await this.dataSource.transaction(async (tx) => {
      // One pin at a time per person, so two at once can't both take the last place.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`chat-pins:${chat.workspaceId}:${actor.userId}`]);
      const mine: Array<{ pinned: boolean }> = await tx.query(`SELECT "pinned_at" IS NOT NULL AS "pinned" FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2`, [chat.id, actor.userId]);
      if (mine[0]?.pinned) return;
      // Only pins of chats they can still read count: the others aren't in their lists.
      const counted: Array<{ count: number }> = await tx.query(
        `SELECT count(*)::int AS "count" FROM "chat_marks" k JOIN "chats" c ON c."id" = k."chat_id"
         WHERE k."workspace_id" = $1 AND k."user_id" = $2 AND k."pinned_at" IS NOT NULL AND c."deleted_at" IS NULL
           AND (c."created_by" = $2 OR EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" = $2))`,
        [chat.workspaceId, actor.userId],
      );
      if ((counted[0]?.count ?? 0) >= PIN_LIMIT) {
        throw conflict(PIN_LIMIT_MESSAGE, { details: { limit: PIN_LIMIT } });
      }
      await this.setMark(tx, chat, actor.userId, { pinnedAt: 'now()', archivedAt: null });
    });
    return this.view(chat, access, actor.userId, role);
  }

  /** Unpins the chat for the caller: it goes back among the others. Not pinned: nothing changes. */
  async unpin(actor: Actor, chatId: string): Promise<ChatDto> {
    const { chat, access, role } = await this.findForMarks(actor, chatId);
    await this.dataSource.query(`UPDATE "chat_marks" SET "pinned_at" = NULL WHERE "chat_id" = $1 AND "user_id" = $2`, [chat.id, actor.userId]);
    await this.dropEmptyMark(chat.id, actor.userId);
    return this.view(chat, access, actor.userId, role);
  }

  /**
   * Archives the chat for the caller: out of their lists (listed with `archived=true`), and
   * unpinned. Nothing else changes: its members still see it, and a run at work in it goes on.
   */
  async archive(actor: Actor, chatId: string): Promise<ChatDto> {
    const { chat, access, role } = await this.findForMarks(actor, chatId);
    await this.dataSource.transaction(async (tx) => {
      const mine: Array<{ archived: boolean }> = await tx.query(`SELECT "archived_at" IS NOT NULL AS "archived" FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2`, [chat.id, actor.userId]);
      if (mine[0]?.archived) return;
      await this.setMark(tx, chat, actor.userId, { pinnedAt: null, archivedAt: 'now()' });
    });
    return this.view(chat, access, actor.userId, role);
  }

  /** Brings an archived chat back to the caller's lists. Not archived: nothing changes. */
  async unarchive(actor: Actor, chatId: string): Promise<ChatDto> {
    const { chat, access, role } = await this.findForMarks(actor, chatId);
    await this.dataSource.query(`UPDATE "chat_marks" SET "archived_at" = NULL WHERE "chat_id" = $1 AND "user_id" = $2`, [chat.id, actor.userId]);
    await this.dropEmptyMark(chat.id, actor.userId);
    return this.view(chat, access, actor.userId, role);
  }

  /**
   * Deletes the chat for everyone: its creator, or an owner or admin of its workspace (one it isn't
   * shared with too: they can stop its runs already); 403 for a member it is shared with. A run at
   * work in it is stopped first, as Stop does. Then, at once: the chat is marked deleted, so every
   * route, list and search leaves it out; its members, everyone's pins and archives, its access
   * requests and its waiting spend requests go; a routine posting in it lets it go; its sessions end
   * and its files' root is archived. Its runs stay, for spend. Deleted already: 404.
   */
  async delete(actor: Actor, chatId: string): Promise<void> {
    // An agent run never deletes a chat: the MCP server offers runs no chat tools.
    if (actor.run) throw forbidden("Deleting a chat is a person's own: an agent run can't.");
    const found = await this.readers.find(chatId, actor.userId);
    if (!found) throw notFound('Chat not found.');
    const membership = await this.access.membership(actor, found.chat.workspaceId).catch(() => {
      throw notFound('Chat not found.');
    });
    const { chat, access } = found;
    if (!canDeleteChat(access, membership.role)) {
      if (!access) throw await this.accessRequests.notShared(chat, actor);
      throw forbidden("Only the chat's creator, or an owner or admin, can delete it.");
    }
    const by = { userId: actor.userId, name: displayName(actor) };
    // A run at work stops first, through Stop's own path; the chat doesn't wait for the runner to end it.
    const stopped = new Set(await this.runs.stopInChat(chat.id, by));
    const deleted = await this.dataSource.transaction(async (tx) => {
      // Messages being sent, and runs being created, take turns with this: they lock the chat too.
      // Its files root is read here, under the lock, so a root made just before is archived too.
      const locked: Array<{ deleted_at: Date | null; files_root_id: string | null }> = await tx.query(
        `SELECT "deleted_at", "files_root_id" FROM "chats" WHERE "id" = $1 FOR UPDATE`,
        [chat.id],
      );
      if (!locked[0] || locked[0].deleted_at) return null;
      await tx.query(`UPDATE "chats" SET "deleted_at" = now(), "deleted_by" = $2 WHERE "id" = $1`, [chat.id, actor.userId]);
      await tx.query(`DELETE FROM "chat_members" WHERE "chat_id" = $1`, [chat.id]);
      await tx.query(`DELETE FROM "chat_marks" WHERE "chat_id" = $1`, [chat.id]);
      await tx.query(`DELETE FROM "chat_access_requests" WHERE "chat_id" = $1`, [chat.id]);
      // Requests still waiting go with it; one being decided now finishes, and its start fails ("Chat not found.").
      await tx.query(`DELETE FROM "spend_requests" WHERE "chat_id" = $1 AND "status" = 'pending'`, [chat.id]);
      // Its runs' cards that wait, a write to an app account's included, can't be allowed any more.
      await tx.query(
        `UPDATE "approvals" SET "status" = 'expired', "decided_at" = now()
         WHERE "status" = 'pending' AND "run_id" IN (SELECT "id" FROM "runs" WHERE "chat_id" = $1)`,
        [chat.id],
      );
      // Its pull requests stop waking it.
      await tx.query(
        `UPDATE "github_task_branches" SET "watch" = false, "watch_stopped_reason" = 'turned_off', "watch_pending" = NULL, "watch_due_at" = NULL
         WHERE "chat_id" = $1 AND "watch"`,
        [chat.id],
      );
      await tx.query(`UPDATE "routines" SET "chat_id" = NULL WHERE "chat_id" = $1`, [chat.id]);
      return { filesRootId: locked[0].files_root_id };
    });
    if (!deleted) throw notFound('Chat not found.');
    // The chat is deleted now. What follows is tidying: each step is tried whatever the others do, and
    // the deleted-chats sweep (ChatSweepService) finishes what fails: stopping runs, archiving files.
    const tidy = async (what: string, step: () => Promise<unknown>) =>
      step().catch((error: unknown) => this.logger.warn(`Deleted chat ${chat.id}: could not ${what}: ${error instanceof Error ? error.message : String(error)}`));
    // A run that a message sent just before the lock started is stopped too.
    await tidy('stop its runs', () => this.runs.stopInChat(chat.id, by, stopped));
    this.searchIndex.chatDeleted(chat.id);
    await tidy('end its sessions', () => this.sessions.endChat(chat.id));
    await tidy('archive its files', () => this.chatFiles.archiveRoot({ id: chat.id, workspaceId: chat.workspaceId, filesRootId: deleted.filesRootId }));
  }

  /**
   * What delete_chat's card says about a chat, as the caller sees it: its title when they read it,
   * else who started it, how many people it is shared with, and whether they may delete it. Null
   * when there is no such chat in a workspace of theirs (or it was deleted): the call then answers
   * 404 itself.
   */
  async deleteFacts(actor: Actor, chatId: string): Promise<(DeleteChatFacts & { canDelete: boolean }) | null> {
    const found = await this.readers.find(chatId, actor.userId);
    if (!found) return null;
    const role = await this.access.membership(actor, found.chat.workspaceId).then(
      (membership) => membership.role,
      () => null,
    );
    if (!role) return null;
    const [creator, counts] = await Promise.all([this.users.findOneBy({ id: found.chat.createdBy }), this.memberCounts([found.chat.id])]);
    return {
      title: found.access ? found.chat.title : null,
      readable: found.access !== null,
      creatorName: creator ? displayName(creator) : 'someone who left',
      memberCount: counts.get(found.chat.id) ?? 0,
      canDelete: canDeleteChat(found.access, role),
    };
  }

  /**
   * The deleted-chats sweep (ChatSweepService): stops runs still at work in deleted chats, and
   * archives the files roots a deletion couldn't. Returns how many of each it tried.
   */
  async sweepDeleted(): Promise<{ runs: number; roots: number }> {
    const runs = await this.runs.stopInDeletedChats();
    // A root storage doesn't have, 10 minutes after the deletion, was never made: nothing to archive.
    const rows: Array<{ id: string; workspace_id: string; files_root_id: string; settled: boolean }> = await this.dataSource.query(
      `SELECT "id", "workspace_id", "files_root_id", "deleted_at" < now() - interval '10 minutes' AS "settled" FROM "chats"
       WHERE "deleted_at" IS NOT NULL AND "files_root_id" IS NOT NULL AND "files_archived_at" IS NULL
       ORDER BY "deleted_at" LIMIT 100`,
    );
    for (const row of rows) {
      await this.chatFiles.archiveRoot({ id: row.id, workspaceId: row.workspace_id, filesRootId: row.files_root_id }, { missingIsDone: row.settled });
    }
    return { runs, roots: rows.length };
  }

  /**
   * A page of a chat's messages, oldest first: the newest `limit` (200 by default), and with
   * `before` the ones before that message. `hasMore` says whether older ones remain. Each is
   * shown as the caller reads it (hidden parts).
   */
  async listMessages(actor: Actor, chatId: string, query: ListMessagesQueryDto = {}): Promise<MessagesPage> {
    const { chat } = await this.find(actor, chatId);
    const limit = Math.min(query.limit ?? MESSAGES_PAGE, MESSAGES_PAGE);
    const page = this.messages
      .createQueryBuilder('m')
      .where('m.chatId = :chatId', { chatId: chat.id })
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.id', 'DESC')
      // One more than the page, to know whether older messages remain.
      .limit(limit + 1);
    if (query.before !== undefined) {
      if (!(await this.messages.existsBy({ id: query.before, chatId: chat.id }))) throw invalid('before must be the id of a message in this chat.');
      // Compared in the database, at its full timestamp precision.
      page.andWhere('(m.created_at, m.id) < (SELECT b.created_at, b.id FROM chat_messages b WHERE b.id = :before)', { before: query.before });
    }
    const rows = await page.getMany();
    const shown = rows.slice(0, limit).reverse();
    return { messages: await this.shownTo(actor.userId, chat.workspaceId, shown), hasMore: rows.length > limit };
  }

  /**
   * Adds a message from the caller and moves the chat's `updatedAt` forward: its creator, or a
   * member with reply access. When an agent answers in this chat (named in the message, the
   * chat's agent, or the workspace's default), it also starts a run that acts for the caller;
   * the message's `runId` names it. One run at a time per chat.
   */
  async postMessage(actor: Actor, chatId: string, input: CreateMessageDto): Promise<MessageDto> {
    const { chat, access } = await this.find(actor, chatId);
    // 403 with whom to ask for reply access, and their request (contracts/chat-sharing.md, "Requesting access").
    if (access === 'view') throw await this.accessRequests.cannotReply(chat, actor);
    const attachments = await this.attachmentsOf(actor, chat, input.attachments ?? []);
    // My files reach a run only when its person chose it, signed in (contracts/product-api.md, "Runs and My files").
    if (input.agent?.myFiles && !isSignedIn(actor)) throw invalid('Only you, signed in, can let a run read your own My files.');
    const myFiles = input.agent?.myFiles === true || attachments.some((attachment) => attachment.myFile);
    const agentId =
      input.agent?.id ?? chat.agentId ?? (await this.agentSettings.resolved(chat.workspaceId)).defaultAgent ?? null;
    const { message, run, waiting } = await this.dataSource.transaction(async (tx) => {
      let run: Run | null = null;
      // Two messages sent at once take turns here, so only one starts a run; so does a deletion.
      const locked = await tx.findOne(Chat, { where: { id: chat.id }, lock: { mode: 'pessimistic_write' } });
      if (!locked || locked.deletedAt) throw notFound('Chat not found.');
      // A lead waiting for the agents it started takes the message, and wakes with it.
      const going = await this.runs.goingInChat(chat.id, tx);
      const waiting = going?.status === 'waiting_helpers' ? going : null;
      if (agentId && going && !waiting) {
        throw conflict('The agent is still working on the last message. Wait for it to finish, or stop it.');
      }
      const saved = await tx.save(
        tx.create(ChatMessage, {
          chatId: chat.id,
          role: 'user',
          content: input.content,
          attachments,
          authorUserId: actor.userId,
          authorName: displayName(actor),
          authorAgent: actorAgent(actor),
        }),
      );
      if (waiting) {
        saved.runId = waiting.id;
        await tx.update(ChatMessage, { id: saved.id }, { runId: waiting.id });
      } else if (agentId) {
        run = await this.runs.create(
          {
            workspaceId: chat.workspaceId,
            kind: 'chat',
            startedBy: actor,
            instruction: input.content,
            agent: agentId,
            model: input.agent?.model ?? null,
            // A remote runner for this message's run only (contracts/remote-runners.md).
            where: input.agent?.where ?? null,
            chatId: chat.id,
            messageId: saved.id,
            myFiles,
          },
          tx,
        );
        saved.runId = run.id;
        await tx.update(ChatMessage, { id: saved.id }, { runId: run.id });
      }
      // The database clock, like the timestamps it compares with. A named agent becomes the chat's.
      await tx.update(Chat, { id: chat.id }, { updatedAt: () => 'now()', ...(input.agent ? { agentId: input.agent.id } : {}) });
      // A chat its sender archived comes back to their list (contracts/product-api.md, "Pin, archive and delete").
      await tx.query(`UPDATE "chat_marks" SET "archived_at" = NULL WHERE "chat_id" = $1 AND "user_id" = $2 AND "archived_at" IS NOT NULL`, [chat.id, actor.userId]);
      await tx.query(`DELETE FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2 AND "pinned_at" IS NULL AND "archived_at" IS NULL`, [chat.id, actor.userId]);
      return { message: saved, run, waiting };
    });
    this.searchIndex.messagePosted(message.id);
    if (run) await this.runs.enqueue(run);
    if (waiting) await this.waitingRuns.wake(waiting.id, { messageId: message.id, from: displayName(actor), text: input.content });
    return toMessageDto(message);
  }

  // --- sharing ---------------------------------------------------------------------------------

  /** Who the chat is shared with. Anyone who reads the chat may ask. */
  async listMembers(actor: Actor, chatId: string): Promise<ChatMembersDto> {
    const { chat } = await this.find(actor, chatId);
    return this.membersOf(chat);
  }

  /**
   * Shares the chat with members of its workspace, or changes their access. People not listed
   * stay as they are. Only the chat's creator can. 400 when someone isn't in the workspace.
   */
  async putMembers(actor: Actor, chatId: string, people: ShareChatPersonDto[]): Promise<ChatMembersDto> {
    const { chat, access } = await this.find(actor, chatId);
    if (access !== 'owner') throw forbidden("Only the chat's creator can share it.");
    const userIds = people.map((person) => person.userId);
    if (new Set(userIds).size !== userIds.length) throw invalid('Each person can be listed once.');
    if (userIds.includes(chat.createdBy)) throw invalid('The chat is already yours: list the people to share it with.');
    await this.requireMembers(chat.workspaceId, userIds);
    if (people.length) {
      // On conflict only the access changes: who shared it, and when, stay.
      await this.members
        .createQueryBuilder()
        .insert()
        .into(ChatMember)
        .values(people.map((person) => ({ chatId: chat.id, userId: person.userId, workspaceId: chat.workspaceId, access: person.access, addedBy: actor.userId })))
        .orUpdate(['access'], ['chat_id', 'user_id'])
        .execute();
      // Their open requests for access this covers are approved, by the creator.
      await this.accessRequests.settle(chat, people, actor.userId);
    }
    return this.membersOf(chat);
  }

  /** Takes someone off the chat: its creator removes anyone, and a member can leave. */
  async removeMember(actor: Actor, chatId: string, userId: string): Promise<void> {
    const { chat, access } = await this.find(actor, chatId);
    if (userId === chat.createdBy) throw invalid("A chat's creator can't leave it.");
    if (access !== 'owner' && userId !== actor.userId) throw forbidden("Only the chat's creator can take people off it. You can leave it yourself.");
    if (!isUuid(userId)) return;
    await this.dataSource.transaction(async (tx) => {
      await tx.delete(ChatMember, { chatId: chat.id, userId });
      // Their pin or archive of it goes with their access.
      await tx.query(`DELETE FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2`, [chat.id, userId]);
    });
  }

  /**
   * For each person, the folders the chat used that they can't open, with how many of its
   * attachments, steps and agent messages used each (and so will be hidden from them). Advice for
   * the chat's creator before sharing: hiding happens whenever someone reads, whatever this said.
   */
  async shareCheck(actor: Actor, chatId: string, userIds: string[]): Promise<ShareCheckResultDto> {
    const { chat, access } = await this.find(actor, chatId);
    if (access !== 'owner') throw forbidden("Only the chat's creator can share it.");
    const people = [...new Set(userIds)];
    await this.requireMembers(chat.workspaceId, people);
    const teams = await this.shareRoots.teams(chat.workspaceId);
    const used = await this.usedRoots(chat, teams);
    const sources = await this.sourceUses.sources(chat.workspaceId);
    const looks = sources.length ? await this.usedSources(chat, sources) : [];
    const accounts = await this.pluginUses.accounts(chat.workspaceId);
    const calls = await this.usedAccounts(chat);
    return {
      people: await Promise.all(
        people.map(async (userId) => {
          // As they would read the chat: its own files are every reader's, never counted; someone's
          // My files is theirs alone, named "<Person>'s files" (contracts/chat-sharing.md).
          const reader = await this.shareRoots.reader(chat.workspaceId, userId, teams, chat.id);
          const hidden = [...used]
            .filter(([rootId]) => !reader.canOpen(rootId))
            .map(([rootId, items]) => ({ rootId, name: reader.nameOf(rootId), items }))
            .sort((a, b) => a.name.localeCompare(b.name) || a.rootId.localeCompare(b.rootId));
          const dataSources = hiddenSourceCounts(looks, await this.sourceUses.reader(chat.workspaceId, userId, sources));
          const plugins = hiddenAccountCounts(calls, await this.pluginUses.reader(chat.workspaceId, userId, accounts));
          return { userId, hidden, dataSources, plugins };
        }),
      ),
    };
  }

  // --- helpers ---------------------------------------------------------------------------------

  /**
   * A chat and the caller's access to it, in a workspace they belong to: 404 when there is no such
   * chat or they aren't in its workspace, and 403 naming its creator when it isn't shared with them.
   */
  private async find(actor: Actor, chatId: string): Promise<{ chat: Chat; access: ChatAccess; role: WorkspaceRole }> {
    const found = await this.readers.find(chatId, actor.userId);
    if (!found) throw notFound('Chat not found.');
    const { role } = await this.access.membership(actor, found.chat.workspaceId).catch(() => {
      throw notFound('Chat not found.');
    });
    // 403 with `details.creator`, whom to ask and the caller's request for access. Nothing else about the chat.
    if (!found.access) throw await this.accessRequests.notShared(found.chat, actor);
    return { chat: found.chat, access: found.access, role };
  }

  /**
   * A chat the caller reads, to pin or archive in their own lists. A person's own marks: an agent
   * run gets none (the MCP server offers runs no chat tools; contracts/product-api.md, "Pin,
   * archive and delete").
   */
  private async findForMarks(actor: Actor, chatId: string): Promise<{ chat: Chat; access: ChatAccess; role: WorkspaceRole }> {
    if (actor.run) throw forbidden("Pinning and archiving are a person's own: an agent run can't.");
    return this.find(actor, chatId);
  }

  /** Sets the caller's marks on a chat, making their row the first time. `now()` is the database's clock. */
  private async setMark(tx: EntityManager, chat: Chat, userId: string, marks: { pinnedAt: 'now()' | null; archivedAt: 'now()' | null }): Promise<void> {
    const value = (mark: 'now()' | null) => (mark ? 'now()' : 'NULL');
    await tx.query(
      `INSERT INTO "chat_marks" ("chat_id", "user_id", "workspace_id", "pinned_at", "archived_at")
       VALUES ($1, $2, $3, ${value(marks.pinnedAt)}, ${value(marks.archivedAt)})
       ON CONFLICT ("chat_id", "user_id") DO UPDATE SET "pinned_at" = EXCLUDED."pinned_at", "archived_at" = EXCLUDED."archived_at"`,
      [chat.id, userId, chat.workspaceId],
    );
  }

  /** A row with neither mark goes. */
  private async dropEmptyMark(chatId: string, userId: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2 AND "pinned_at" IS NULL AND "archived_at" IS NULL`, [chatId, userId]);
  }

  /** The caller's own marks on a chat. */
  private async marksOf(chatId: string, userId: string): Promise<{ pinned: boolean; archived: boolean }> {
    const rows: Array<{ pinned: boolean; archived: boolean }> = await this.dataSource.query(
      `SELECT "pinned_at" IS NOT NULL AS "pinned", "archived_at" IS NOT NULL AS "archived" FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2`,
      [chatId, userId],
    );
    return { pinned: rows[0]?.pinned ?? false, archived: rows[0]?.archived ?? false };
  }

  private async view(chat: Chat, access: ChatAccess, userId: string, role: WorkspaceRole): Promise<ChatDto> {
    const [active, counts, marks] = await Promise.all([this.runs.activeInChats([chat.id]), this.memberCounts([chat.id]), this.marksOf(chat.id, userId)]);
    return toChatDto(chat, { access, memberCount: counts.get(chat.id) ?? 0, ...marks, canDelete: canDeleteChat(access, role) }, active.get(chat.id) ?? null);
  }

  /** How many people each chat is shared with. */
  private async memberCounts(chatIds: string[]): Promise<Map<string, number>> {
    if (!chatIds.length) return new Map();
    const rows: Array<{ chat_id: string; count: number }> = await this.dataSource.query(
      `SELECT "chat_id", count(*)::int AS "count" FROM "chat_members" WHERE "chat_id" = ANY($1::uuid[]) GROUP BY "chat_id"`,
      [chatIds],
    );
    return new Map(rows.map((row) => [row.chat_id, row.count]));
  }

  private async membersOf(chat: Chat): Promise<ChatMembersDto> {
    const [creator, rows] = await Promise.all([
      this.users.findOneBy({ id: chat.createdBy }),
      this.dataSource.query(
        `SELECT cm."user_id", cm."access", cm."added_at", cm."added_by", u."name", u."email", u."image", a."name" AS "adder_name", a."email" AS "adder_email"
         FROM "chat_members" cm
         JOIN "users" u ON u."id" = cm."user_id"
         LEFT JOIN "users" a ON a."id" = cm."added_by"
         WHERE cm."chat_id" = $1
         ORDER BY cm."added_at", u."name", cm."user_id"`,
        [chat.id],
      ) as Promise<
        Array<{
          user_id: string;
          access: 'view' | 'reply';
          added_at: Date;
          added_by: string | null;
          name: string;
          email: string;
          image: string | null;
          adder_name: string | null;
          adder_email: string | null;
        }>
      >,
    ]);
    return {
      creator: { userId: chat.createdBy, name: creator ? displayName(creator) : '', image: creator?.image ?? null },
      members: rows.map((row) => ({
        userId: row.user_id,
        name: displayName({ name: row.name, email: row.email }),
        image: row.image,
        access: row.access,
        addedBy: row.added_by ? { userId: row.added_by, name: displayName({ name: row.adder_name ?? '', email: row.adder_email ?? '' }) } : null,
        addedAt: row.added_at,
      })),
    };
  }

  /** 400 unless every one of these people is a member of the workspace. */
  private async requireMembers(workspaceId: string, userIds: string[]): Promise<void> {
    if (!userIds.length) return;
    const rows: Array<{ user_id: string }> = await this.dataSource.query(
      `SELECT "user_id" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = ANY($2::uuid[])`,
      [workspaceId, userIds],
    );
    const members = new Set(rows.map((row) => row.user_id));
    const outside = userIds.filter((userId) => !members.has(userId));
    if (outside.length) {
      throw invalid(`Chats can be shared only with members of their workspace. Not a member: ${outside.join(', ')}.`, { details: { userIds: outside } });
    }
  }

  /**
   * The attachments with the share root each is in, so readers who can't open that folder get
   * them hidden. The caller must be able to open each one (400 otherwise).
   */
  private async attachmentsOf(actor: Actor, chat: Chat, attached: Array<{ nodeId: string }>): Promise<MessageAttachment[]> {
    if (!attached.length) return [];
    const workspaceId = chat.workspaceId;
    try {
      // The chat's own files first (pasted and dropped: its private root), then the person's folders,
      // their own My files among them when they are signed in (contracts/product-api.md, "Runs and My files").
      const chatFiles = chat.filesRootId
        ? this.storage.withToken((await this.storageAccess.issueRoots(actor, workspaceId, { [chat.filesRootId]: ['list', 'read'] })).token)
        : null;
      const signedIn = isSignedIn(actor);
      const mine = signedIn ? await this.myFiles.rootOf(workspaceId, actor.userId) : null;
      let person: ReturnType<StoragePublicClient['withToken']> | null = null;
      return await Promise.all(
        attached.map(async ({ nodeId }): Promise<MessageAttachment> => {
          const own = chatFiles ? await chatFiles.node(nodeId) : null;
          if (own) {
            return { nodeId, rootId: own.rootId, chatFile: { name: own.name, size: own.size ?? null, mediaType: own.mediaType ?? null } };
          }
          person ??= this.storage.withToken((await this.storageAccess.issue(actor, workspaceId, undefined, signedIn ? { myFiles: 'read' } : {})).token);
          const node = await person.node(nodeId);
          if (!node) throw invalid(`You can attach only files and folders you can open; ${nodeId} isn't one.`);
          if (mine && node.rootId === mine) {
            return { nodeId, rootId: node.rootId, myFile: { name: node.name, size: node.size ?? null, mediaType: node.mediaType ?? null } };
          }
          return { nodeId, rootId: node.rootId };
        }),
      );
    } catch (error) {
      if (error instanceof StorageError) {
        if (error.unavailable) throw storageUnavailable();
        if (error.status === 403) throw invalid('You can attach only files and folders you can open.');
      }
      throw error;
    }
  }

  /** Messages as one reader sees them: hidden parts per their access now. */
  private async shownTo(userId: string, workspaceId: string, messages: ChatMessage[]): Promise<MessageDto[]> {
    if (!messages.length) return [];
    const teams = await this.shareRoots.teams(workspaceId);
    const reader = await this.shareRoots.reader(workspaceId, userId, teams, messages[0]?.chatId);
    const legacy = await this.legacyRoots(workspaceId, messages, teams);
    const sources = await this.sourceUses.sources(workspaceId);
    const sourceReader = await this.sourceUses.reader(workspaceId, userId, sources);
    const legacySources = await this.legacySources(workspaceId, messages, sources);
    const plugins = await this.pluginUses.reader(workspaceId, userId);
    return messages.map((message) => shownMessage(message, reader, userId, legacy, sourceReader, legacySources, plugins));
  }

  /**
   * The app accounts the chat's parts used, with how many used each: plugin calls' steps, approval
   * cards and agents' messages (contracts/chat-sharing.md, "Plugins"). The calls' own records
   * (`plugin.used`) aren't parts anyone sees, so they aren't counted.
   */
  private async usedAccounts(chat: Chat): Promise<Map<string, number>> {
    const rows: Array<{ account: string; items: number }> = await this.dataSource.query(
      `SELECT x."account", sum(x."items")::int AS "items" FROM (
         SELECT p."account"::text AS "account", count(*) AS "items"
         FROM "run_roots" rr JOIN "runs" r ON r."id" = rr."run_id", unnest(rr."plugins") AS p("account")
         WHERE r."chat_id" = $1 AND rr."ref" <> $2 GROUP BY 1
         UNION ALL
         SELECT p."account"::text, count(*) FROM "chat_messages" m, unnest(m."plugin_uses") AS p("account")
         WHERE m."chat_id" = $1 AND m."role" = 'assistant' GROUP BY 1
       ) x GROUP BY 1`,
      [chat.id, PLUGIN_USE_REF],
    );
    return new Map(rows.filter((row) => isUuid(row.account)).map((row) => [row.account, row.items]));
  }

  /**
   * Agents' messages saved before data sources were recorded on them have none on record: they
   * count as looking at every source the person they were written for can query now, as their
   * audience now.
   */
  private async legacySources(workspaceId: string, messages: ChatMessage[], sources: readonly SourceFacts[]): Promise<Map<string, SourceUse[]>> {
    const people = [
      ...new Set(messages.filter((m) => m.role === 'assistant' && m.sourceUses === null && m.authorUserId).map((m) => m.authorUserId!)),
    ];
    const uses = await Promise.all(people.map((person) => this.sourceUses.personUses(workspaceId, person, sources)));
    return new Map(people.map((person, index) => [person, uses[index]!]));
  }

  /**
   * The data source uses of the chat's steps and agents' messages, one list per part: a step's
   * own with what its run's calls ran as on the same sources, a message's as recorded (or, from
   * before they were, every source its person can query now).
   */
  private async usedSources(chat: Chat, sources: readonly SourceFacts[]): Promise<SourceUse[][]> {
    const [steps, messages] = (await Promise.all([
      this.dataSource.query(
        `SELECT rr."run_id", rr."sources" FROM "run_roots" rr JOIN "runs" r ON r."id" = rr."run_id"
         WHERE r."chat_id" = $1 AND rr."kind" = 'step' AND cardinality(rr."sources") > 0`,
        [chat.id],
      ),
      this.dataSource.query(
        `SELECT "source_uses", "author_user_id" FROM "chat_messages"
         WHERE "chat_id" = $1 AND "role" = 'assistant' AND ("source_uses" IS NULL OR cardinality("source_uses") > 0)`,
        [chat.id],
      ),
    ])) as [Array<{ run_id: string; sources: string[] }>, Array<{ source_uses: string[] | null; author_user_id: string | null }>];
    const calls = await this.sourceUses.callsOfRuns([...new Set(steps.map((row) => row.run_id))]);
    const parts: SourceUse[][] = steps.map((row) => {
      const own = usesOfKeys(row.sources);
      const looked = new Set(own.map((use) => use.sourceId));
      return [...own, ...(calls.get(row.run_id) ?? []).filter((use) => looked.has(use.sourceId))];
    });
    const legacy = new Map<string, Promise<SourceUse[]>>();
    for (const row of messages) {
      if (row.source_uses) {
        parts.push(usesOfKeys(row.source_uses));
      } else if (row.author_user_id) {
        const person = row.author_user_id;
        if (!legacy.has(person)) legacy.set(person, this.sourceUses.personUses(chat.workspaceId, person, sources));
        parts.push(await legacy.get(person)!);
      }
    }
    return parts;
  }

  /**
   * Agents' messages saved before chats could be shared have no roots on record: they count as
   * using every folder the person they were written for can open now.
   */
  private async legacyRoots(workspaceId: string, messages: ChatMessage[], teams: readonly TeamRoot[]): Promise<Map<string, string[]>> {
    const people = [
      ...new Set(messages.filter((m) => m.role === 'assistant' && m.sourceRoots === null && m.authorUserId).map((m) => m.authorUserId!)),
    ];
    const roots = await Promise.all(people.map((person) => this.shareRoots.rootsOf(workspaceId, person, teams)));
    return new Map(people.map((person, index) => [person, roots[index]!]));
  }

  /** The share roots the chat used, with how many of its parts used each: attachments, steps and agents' messages. */
  private async usedRoots(chat: Chat, teams: readonly TeamRoot[]): Promise<Map<string, number>> {
    const [attachments, steps, messages, legacy] = (await Promise.all([
      this.dataSource.query(
        `SELECT a."value"->>'rootId' AS "root", count(*)::int AS "items"
         FROM "chat_messages" m, jsonb_array_elements(m."attachments") a
         WHERE m."chat_id" = $1 AND a."value" ? 'rootId' GROUP BY 1`,
        [chat.id],
      ),
      this.dataSource.query(
        `SELECT u."root"::text AS "root", count(*)::int AS "items"
         FROM "run_roots" rr JOIN "runs" r ON r."id" = rr."run_id", unnest(rr."roots") AS u("root")
         WHERE r."chat_id" = $1 AND rr."kind" = 'step' GROUP BY 1`,
        [chat.id],
      ),
      this.dataSource.query(
        `SELECT u."root"::text AS "root", count(*)::int AS "items"
         FROM "chat_messages" m, unnest(m."source_roots") AS u("root")
         WHERE m."chat_id" = $1 AND m."role" = 'assistant' GROUP BY 1`,
        [chat.id],
      ),
      this.dataSource.query(
        `SELECT "author_user_id" AS "person", count(*)::int AS "items" FROM "chat_messages"
         WHERE "chat_id" = $1 AND "role" = 'assistant' AND "source_roots" IS NULL AND "author_user_id" IS NOT NULL GROUP BY 1`,
        [chat.id],
      ),
    ])) as [Array<{ root: string; items: number }>, Array<{ root: string; items: number }>, Array<{ root: string; items: number }>, Array<{ person: string; items: number }>];
    const used = new Map<string, number>();
    const add = (root: string, items: number) => used.set(root, (used.get(root) ?? 0) + items);
    for (const row of [...attachments, ...steps, ...messages]) if (isUuid(row.root)) add(row.root, row.items);
    for (const row of legacy) for (const root of await this.shareRoots.rootsOf(chat.workspaceId, row.person, teams)) add(root, row.items);
    return used;
  }
}

/**
 * For each data source, how many of these parts look at it as an audience the reader may not see
 * as: share-check's `dataSources`, by name.
 */
function hiddenSourceCounts(parts: readonly SourceUse[][], reader: SourceReader): Array<{ sourceId: string; name: string; items: number }> {
  const counts = new Map<string, number>();
  for (const part of parts) {
    for (const sourceId of new Set(hiddenUses(part, reader).map((use) => use.sourceId))) counts.set(sourceId, (counts.get(sourceId) ?? 0) + 1);
  }
  return [...counts]
    .map(([sourceId, items]) => ({ sourceId, name: reader.nameOf(sourceId), items }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.sourceId.localeCompare(b.sourceId));
}

/** For each app account, how many parts used it that the reader couldn't use: share-check's `plugins`, by handle. */
function hiddenAccountCounts(used: ReadonlyMap<string, number>, reader: PluginReader): Array<{ accountId: string; name: string; items: number }> {
  return [...used]
    .filter(([accountId]) => !reader.canUse(accountId))
    .map(([accountId, items]) => ({ accountId, name: reader.nameOf(accountId), items }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.accountId.localeCompare(b.accountId));
}

/**
 * One message as a reader sees it. `legacy`: what the people of agents' messages from before
 * sharing can open; `legacySources`: the sources they can query, for messages from before those
 * were recorded.
 */
function shownMessage(
  message: ChatMessage,
  reader: Reader,
  readerId: string,
  legacy: ReadonlyMap<string, string[]>,
  sources: SourceReader,
  legacySources: ReadonlyMap<string, SourceUse[]>,
  plugins: PluginReader,
): MessageDto {
  const dto = toMessageDto(message);
  if (message.role === 'assistant') {
    const roots = messageRoots(message.sourceRoots, (message.authorUserId && legacy.get(message.authorUserId)) || []);
    const uses = messageUses(message.sourceUses, (message.authorUserId && legacySources.get(message.authorUserId)) || []);
    const hidden = hiddenBy(roots, uses, reader, sources, { accounts: message.pluginUses ?? [], reader: plugins });
    if (hidden) return { ...dto, content: '', attachments: [], hidden: true, ...hidden };
    // A post's attachments follow the attachment rule too (their folders are among its roots already).
    return { ...dto, attachments: (message.attachments ?? []).map((attachment) => attachmentFor(attachment, reader, false)) };
  }
  // A routine's message about a plugin event: the account's, as what followed it (contracts/routines.md, "Plugin").
  const unusable = message.authorAgent?.id === 'routine' ? (message.pluginUses ?? []).filter((accountId) => !plugins.canUse(accountId)) : [];
  if (unusable.length) {
    const line = startedByOf(message.content) ?? 'Started by a plugin event';
    return { ...dto, content: line, attachments: [], hidden: true, sources: [], dataSources: [], plugins: [...new Set(unusable.map((accountId) => plugins.nameOf(accountId)))] };
  }
  return { ...dto, attachments: (message.attachments ?? []).map((attachment) => attachmentFor(attachment, reader, message.authorUserId === readerId)) };
}
