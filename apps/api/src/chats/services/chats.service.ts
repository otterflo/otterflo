import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { MANIFEST_FILE } from '@otterflo/design';
import { type DataSource, type EntityManager, In, IsNull, Not, type Repository } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { nameInQuotes } from '../../common/lib/quoted-text.js';
import { Run } from '../../runs/entities/run.entity.js';
import type { RunWhere } from '../../runs/lib/run-types.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { WaitingRuns } from '../../runs/services/waiting-runs.js';
import { RunEventListeners } from '../../runs/services/run-event-listeners.js';
import type { StoredRunEvent } from '../../runs/lib/run-events.js';
import { ChatLeads } from './chat-leads.js';
import { ChatAnswers } from './chat-answers.js';
import { type AboutPerson, AboutKindsService } from './about-kinds.service.js';
import { GITHUB_AGENT } from '../../github/lib/github-types.js';
import { attachmentFor, canOpenPath, forOwnRun, HIDDEN_WORDS, hiddenBy, hiddenChats, isOwnSql, messageRoots, messageUses, newsHiddenBy, type Reader, readerOfMessage, type TeamRoot, unplacedNews } from '../../sharing/lib/hidden-parts.js';
import { chatOfPath } from '../lib/chat-files.js';
import { readableChats } from '../lib/readable-chats.js';
import type { PluginReader } from '../../sharing/lib/plugin-uses.js';
import { startedByOf } from '../../routines/lib/plugin-triggers.js';
import { ROUTINE_AGENT_ID } from '../../routines/lib/routine-types.js';
import { hiddenUses, type SourceFacts, type SourceReader, type SourceUse } from '../../sharing/lib/source-uses.js';
import { AccessRequestsService } from '../../sharing/services/access-requests.service.js';
import { type ChatAccess, ChatReadersService } from '../../sharing/services/chat-readers.service.js';
import { ChatUsesService } from '../../sharing/services/chat-uses.service.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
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
  type PostMessageDto,
  type SendRunMessageDto,
  type ShareChatPersonDto,
  type ShareCheckResultDto,
} from '../dto/chats.dto.js';
import type { DeleteChatFacts } from '../../mcp/lib/approval-text.js';
import { canDeleteChat, PIN_LIMIT, PIN_LIMIT_MESSAGE } from '../lib/chat-marks.js';
import { reportFor } from '../lib/message-reports.js';
import { aboutFor, type AboutThing, fileUses, type StoredAbout, storedAbout } from '../lib/message-about.js';
import { fileOpen, type FilePlace, fileRootsNow, followedFile, KNOWN_FILE, unfollowedFolder } from '../lib/about-files.js';
import { isPrivateRootId } from '../lib/chat-files.js';
import { RATING_BY_RUN, ratingRefusal, type MessageRating } from '../lib/message-ratings.js';
import type { MessageRatingDto } from '../dto/message-ratings.dto.js';
import type { MessageAboutInputDto } from '../dto/message-about.dto.js';
import { batchInstruction, deliveryOf, movedStop, namesMyFiles, nextBatch, nextRunChoice, Offsets, refusedStart, sentSignedIn } from '../lib/queued-messages.js';
import { ChatMark } from '../entities/chat-mark.entity.js';
import { ChatMember } from '../entities/chat-member.entity.js';
import { ChatMessage, type MessageAttachment, type MessageSentWith } from '../entities/chat-message.entity.js';
import { Chat } from '../entities/chat.entity.js';
import { ChatEventsService } from './chat-events.service.js';
import { ChatFilesService } from './chat-files.service.js';
import { ChatRatingsService } from './chat-ratings.service.js';
import { ChatFocusService } from '../../tasks/services/chat-focus.service.js';
import { TaskStorageService } from '../../tasks/services/task-storage.js';
import { PROJECT_FILE_NAME } from '../../tasks/lib/project-file.js';
import { memoryActivity } from '../../memory/lib/memory-activity.js';

/** A page of a chat's messages, oldest first. `hasMore`: older messages remain (page back with `before`). */
export interface MessagesPage {
  messages: MessageDto[];
  hasMore: boolean;
}

/** How a chat looks to one caller: their access, its members, and their own marks on it. */
type ChatView = Pick<ChatDto, 'access' | 'memberCount' | 'pinned' | 'archived' | 'canDelete'>;

const toChatDto = (chat: Chat, view: ChatView, activeRun: ChatDto['activeRun'] = null, lead: ChatDto['lead'] = null, focus: ChatDto['focus'] = null): ChatDto => ({
  id: chat.id,
  workspaceId: chat.workspaceId,
  title: chat.title,
  createdBy: chat.createdBy,
  agentId: chat.agentId,
  effort: chat.effort ?? null,
  createdAt: chat.createdAt,
  updatedAt: chat.updatedAt,
  activeRun,
  access: view.access,
  memberCount: view.memberCount,
  pinned: view.pinned,
  archived: view.archived,
  canDelete: view.canDelete,
  focus,
  lead,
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
  // What a person's message is about (contracts/product-api.md, "What a message is about"); null on every other message.
  about: aboutFor(message.about, true, true),
  author: { userId: message.authorUserId, agent: message.authorAgent, name: message.authorName },
  runId: message.runId ?? null,
  // Posts and the session (contracts/agent-runs.md): an agent's message saved the old way is `legacy`.
  source: message.role === 'assistant' ? (message.source ?? 'legacy') : null,
  model: message.model ? { provider: message.model.provider, id: message.model.id } : null,
  // A report of an agent a chat run started (contracts/agent-swarms.md, "A lead that stays"); null on every other message.
  report: reportFor(message.report, false),
  // Sent while an agent worked (contracts/agent-runs.md, "Messages while a run works"); null on every other message.
  delivery: deliveryOf(message),
  createdAt: message.createdAt,
});

/** The most files one message carries, attached by its sender or added for what it is about. */
const MAX_ATTACHMENTS = 20;
/** Folders storage is asked about at once. */
const FOLDERS_AT_ONCE = 6;

/** A file or folder a person can open, and its attachment as it is kept. */
interface FoundFile {
  node: StorageNode;
  attachment: MessageAttachment;
  /** The tree it was found in, as they open it. */
  tree: StorageSession;
}

const factsOf = (node: StorageNode) => ({ name: node.name, size: node.size ?? null, mediaType: node.mediaType ?? null });

/**
 * What words Otterflo wrote in a person's name tell of. A shared chat hides them, and what their run says after them,
 * from readers who can't see that (contracts/chat-sharing.md, "Hidden parts").
 */
export interface ToldOf {
  /** The run whose decision card they answer: all it had used. */
  cardAnswer?: string;
  /** The folders they tell of: a repo's, for an ask to fix something in it; a file's, for a comment on it that asks an agent. */
  tellsOfRoots?: string[] | null;
}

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
  private readonly query = (sql: string, params: unknown[]): Promise<unknown> => this.dataSource.query(sql, params);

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
    private readonly chatUses: ChatUsesService,
    private readonly myFiles: MyFilesService,
    private readonly sessions: SessionsService,
    private readonly chatFiles: ChatFilesService,
    // Someone wrote, for the others in the chat (contracts/agents-anywhere.md, "Keeping them current").
    private readonly chatEvents: ChatEventsService,
    // A message to a lead waiting for the agents it started wakes it (contracts/agent-swarms.md, "Waiting and waking").
    private readonly waitingRuns: WaitingRuns,
    // Standing leads in the list, and typed answers to decision cards (contracts/agent-swarms.md, "A lead that stays", "Asking the person").
    private readonly chatLeads: ChatLeads,
    private readonly chatAnswers: ChatAnswers,
    private readonly runEvents: RunEventListeners,
    // A chat's focus (contracts/product-api.md, "A chat's focus").
    private readonly focuses: ChatFocusService,
    // Where a folder a message is about is now (lib/about-files.ts).
    private readonly taskStorage: TaskStorageService,
    // Good answer and Bad answer (contracts/product-api.md, "Rating an answer").
    private readonly ratings: ChatRatingsService,
    // What messages are about (contracts/product-api.md, "What a message is about"): files and chats are this module's.
    private readonly aboutKinds: AboutKindsService,
  ) {
    // Messages still waiting when a run ends go to the chat's next run (contracts/agent-runs.md, "Messages while a run works").
    this.runs.onRunEnded((event) => this.settleQueued(event));
    // A message sent while an agent worked answers a decision card it names once the agent has it, never before.
    this.runEvents.add(['message.delivered'], (event) => this.answeredOnDelivery(event));
    this.aboutKinds.set('node', {
      resolve: (id, person) => this.aboutFile(id, person),
      visible: async (items, reader) => {
        const [now, folders] = await Promise.all([
          fileRootsNow(this.query, items.map(({ about }) => followedFile(about))),
          this.folderRootsNow(reader.workspaceId, items.flatMap(({ about }) => unfollowedFolder(about) ?? [])),
        ]);
        return items.map((item) => {
          const folder = unfollowedFolder(item.about);
          // In no team's folder any more: its sender alone still sees what they sent.
          if (folder && !folders.has(folder)) return item.own;
          return fileOpen(item, reader.roots, (folder ? folders.get(folder) : now.get(followedFile(item.about))) ?? null);
        });
      },
    });
    this.aboutKinds.set('chat', {
      resolve: async (id, { actor, workspaceId }) => {
        const found = await this.readers.find(id, actor.userId);
        if (!found?.access || found.chat.workspaceId !== workspaceId) return null;
        const name = found.chat.title?.trim() || 'New chat';
        return { id: found.chat.id, name, uses: { chats: [found.chat.id] }, said: `the chat ${nameInQuotes(name)} (id ${found.chat.id})` };
      },
      visible: async (items, reader) => {
        const readable = await readableChats(this.query, reader.workspaceId, reader.userId, items.map(({ about }) => about.id));
        return items.map(({ about }) => readable.has(about.id));
      },
    });
  }

  /**
   * The caller's chats in a workspace, theirs and those shared with them, most recently active
   * first. With `file`, only those with a message that attached the file or is about it, or a run
   * that changed it (the Files side panel's "This file", W92).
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
    const used = options.file ? await this.chatsUsingFile(actor, workspaceId, chats.map((chat) => chat.id), options.file) : null;
    const listed = used ? chats.filter((chat) => used.has(chat.id)) : chats;
    const ids = listed.map((chat) => chat.id);
    const [active, counts, leads, focuses] = await Promise.all([
      this.runs.activeInChats(ids),
      this.memberCounts(ids),
      this.chatLeads.of(actor, workspaceId, ids),
      this.focuses.shown(workspaceId, actor.userId, listed.map((chat) => chat.focusId)),
    ]);
    return listed.map((chat) => {
      const access: ChatAccess = chat.createdBy === actor.userId ? 'owner' : (sharedAccess.get(chat.id) ?? 'view');
      const mark = marks.get(chat.id);
      return toChatDto(
        chat,
        { access, memberCount: counts.get(chat.id) ?? 0, pinned: mark?.pinned ?? false, archived: mark?.archived ?? false, canDelete: canDeleteChat(access, role) },
        active.get(chat.id) ?? null,
        leads.get(chat.id) ?? null,
        (chat.focusId && focuses.get(chat.focusId)) || null,
      );
    });
  }

  /**
   * Of these chats, the ones that attached the file in a message or changed it in a run, as this
   * reader sees them: an attachment or a changed file that is hidden from them there doesn't count
   * (contracts/chat-sharing.md, "Hidden parts"). What they attached, or their own run changed, does.
   * One that a message is only about counts while the caller could open it: the message itself tells
   * them no more than that there is something (contracts/product-api.md, "What a message is about").
   */
  private async chatsUsingFile(actor: Actor, workspaceId: string, chatIds: string[], file: { nodeId: string; path?: string }): Promise<Set<string>> {
    if (chatIds.length === 0) return new Set();
    const { userId } = actor;
    const reader = await this.shareRoots.reader(workspaceId, userId);
    const rows: Array<{ chat_id: string; attachment: MessageAttachment | null; about: StoredAbout | null; own: boolean; answer: boolean }> = await this.dataSource.query(
      `SELECT DISTINCT m."chat_id", a."value" AS "attachment",
         CASE WHEN a."value"->'about' = 'true'::jsonb THEN jsonb_set(m."about", '{parts}', '[]') END AS "about",
         m."role" = 'user' AND m."author_user_id" = $4 AS "own", ${isOwnSql('m', '$4')} AS "answer"
        FROM "chat_messages" m, jsonb_array_elements(m."attachments") a
        WHERE m."chat_id" = ANY($1::uuid[]) AND m."attachments" @> jsonb_build_array(jsonb_build_object('nodeId', $2::text))
          AND a."value"->>'nodeId' = $2::text AND m."delivery_state" IS DISTINCT FROM 'removed'
       UNION
       SELECT DISTINCT "chat_id", NULL::jsonb, NULL::jsonb, "started_by" = $4, false FROM "runs"
        WHERE "chat_id" = ANY($1::uuid[]) AND $3::text IS NOT NULL AND "changed_files" ? $3::text`,
      [chatIds, file.nodeId, file.path ?? null, userId],
    );
    const opensPath = !!file.path && canOpenPath(file.path, reader);
    // A chat's own files are open to all its readers.
    const inChat = file.path ? chatOfPath(file.path) : null;
    const opens = ({ chat_id, attachment, own, answer }: (typeof rows)[number]) =>
      own || (attachment ? !('hidden' in attachmentFor(attachment, answer ? forOwnRun(reader) : reader, false)) : opensPath || chat_id === inChat);
    const shown = rows.filter((row) => !row.about && opens(row));
    const used = new Set(shown.map((row) => row.chat_id));
    const named = rows.filter((row) => row.about && !used.has(row.chat_id)).map((row) => ({ chatId: row.chat_id, about: row.about!, own: row.own === true && isSignedIn(actor) }));
    if (!named.length) return used;
    const [sources, accounts] = await Promise.all([this.sourceUses.reader(workspaceId, userId), this.pluginUses.reader(workspaceId, userId)]);
    const seen = await this.aboutKinds.visible(named, { workspaceId, userId, roots: reader, sources, accounts });
    named.forEach(({ chatId }, at) => {
      if (seen[at]) used.add(chatId);
    });
    return used;
  }

  /** Starts a chat, with a focus when one is named: a team the caller is in, or a project they can open (400 otherwise). */
  async create(actor: Actor, workspaceId: string, input: { title?: string; focusId?: string | null } = {}): Promise<ChatDto> {
    await this.access.membership(actor, workspaceId);
    const focus = input.focusId ? await this.focuses.check(workspaceId, actor.userId, input.focusId) : null;
    const chat = await this.chats.save(this.chats.create({ workspaceId, createdBy: actor.userId, title: input.title ?? null, focusId: focus?.id ?? null }));
    this.searchIndex.chatChanged(chat.id);
    return toChatDto(chat, { access: 'owner', memberCount: 0, pinned: false, archived: false, canDelete: true }, null, null, focus);
  }

  async get(actor: Actor, chatId: string): Promise<ChatDto> {
    const { chat, access, role } = await this.find(actor, chatId);
    return this.view(chat, access, actor.userId, role);
  }

  /**
   * Renames a chat (null clears its title), sets its focus (null: the whole workspace), or both.
   * Only its creator can. A focus must be a team they're in or a project they can open (400
   * otherwise); its runs from then on work from there (contracts/product-api.md, "A chat's focus").
   * Its place in the list stays.
   */
  async update(actor: Actor, chatId: string, input: { title?: string | null; focusId?: string | null }): Promise<ChatDto> {
    if (input.title === undefined && input.focusId === undefined) throw invalid('Send title, focusId or both.');
    const { chat, access, role } = await this.find(actor, chatId);
    if (access !== 'owner') {
      throw forbidden(input.title !== undefined ? "Only the chat's creator can rename it." : "Only the chat's creator can change its focus.");
    }
    const focus = input.focusId ? await this.focuses.check(chat.workspaceId, actor.userId, input.focusId) : null;
    // Not through the entity: `updatedAt` moves with messages only.
    if (input.title !== undefined) {
      await this.dataSource.query(`UPDATE "chats" SET "title" = $2 WHERE "id" = $1`, [chat.id, input.title]);
      chat.title = input.title;
      this.searchIndex.chatChanged(chat.id);
    }
    if (input.focusId !== undefined) {
      await this.dataSource.query(`UPDATE "chats" SET "focus_id" = $2 WHERE "id" = $1`, [chat.id, focus?.id ?? null]);
      chat.focusId = focus?.id ?? null;
    }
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
      await tx.query(`DELETE FROM "chat_message_ratings" WHERE "chat_id" = $1`, [chat.id]);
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
   * `before` the ones before that message, or with `run` only that run's. `hasMore` says whether
   * older ones remain. Each is shown as the caller reads it (hidden parts).
   */
  async listMessages(actor: Actor, chatId: string, query: ListMessagesQueryDto = {}): Promise<MessagesPage> {
    const { chat } = await this.find(actor, chatId);
    const limit = Math.min(query.limit ?? MESSAGES_PAGE, MESSAGES_PAGE);
    const page = this.messages
      .createQueryBuilder('m')
      .where('m.chatId = :chatId', { chatId: chat.id })
      // A message its sender took back before the agent had it is no one's to read.
      .andWhere(`m.delivery_state IS DISTINCT FROM 'removed'`)
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.id', 'DESC')
      // One more than the page, to know whether older messages remain.
      .limit(limit + 1);
    if (query.run !== undefined) page.andWhere('m.runId = :run', { run: query.run });
    if (query.before !== undefined) {
      if (!(await this.messages.existsBy({ id: query.before, chatId: chat.id }))) throw invalid('before must be the id of a message in this chat.');
      // Compared in the database, at its full timestamp precision.
      page.andWhere('(m.created_at, m.id) < (SELECT b.created_at, b.id FROM chat_messages b WHERE b.id = :before)', { before: query.before });
    }
    const rows = await page.getMany();
    const shown = rows.slice(0, limit).reverse();
    const messages = await this.shownTo(actor, chat.workspaceId, shown);
    // The caller's own rating of each agent's answer they see (contracts/product-api.md, "Rating an answer").
    const mine = await this.ratings.mine(actor.userId, messages.filter((message) => !ratingRefusal(message)).map((message) => message.id));
    return {
      messages: messages.map((message) => (message.role === 'assistant' ? { ...message, myRating: mine.get(message.id) ?? null } : message)),
      hasMore: rows.length > limit,
    };
  }

  /**
   * Rates an agent's answer for the caller (contracts/product-api.md, "Rating an answer"): `up`
   * (Good answer) or `down` (Bad answer), replacing the one they gave before; null takes theirs
   * back. One per person per message, and only theirs to see. Anyone who reads the chat may, view
   * members too, never an agent run; only an agent's answer the caller sees (400 for a person's
   * message, 403 for an answer hidden from them). Taking a rating back needs neither.
   */
  async rateMessage(actor: Actor, chatId: string, messageId: string, value: MessageRating | null): Promise<MessageRatingDto> {
    if (actor.run) throw forbidden(RATING_BY_RUN);
    const { chat } = await this.find(actor, chatId);
    if (!isUuid(messageId)) throw notFound('Message not found.');
    const found = await this.messages.findOne({ where: { id: messageId, chatId: chat.id } });
    // A message its sender took back is no one's to read.
    if (!found || found.deliveryState === 'removed') throw notFound('Message not found.');
    if (value === null) {
      await this.ratings.clear(actor.userId, found.id);
      return { messageId: found.id, rating: null };
    }
    const [shown] = await this.shownTo(actor, chat.workspaceId, [found]);
    const refusal = ratingRefusal(shown ?? found);
    if (refusal) throw found.role === 'assistant' ? forbidden(refusal) : invalid(refusal);
    await this.ratings.set(chat, actor.userId, found.id, value);
    return { messageId: found.id, rating: value };
  }

  /**
   * Adds a message from the caller and moves the chat's `updatedAt` forward: its creator, or a
   * member with reply access. When an agent answers in this chat (named in the message, the
   * chat's agent, or the workspace's default), it also starts a run that acts for the caller;
   * the message's `runId` names it. One run at a time per chat: a lead waiting for the agents it
   * started wakes with its own person's message, sent signed in; anyone else's answers `409`.
   * `options`: for words Otterflo wrote in the caller's name, what they tell of.
   *
   * With `answer: false` it is for the people in the chat (contracts/product-api.md, "A message for
   * people only"): saved, and nothing starts. An agent at work goes on without it, a waiting lead
   * waits on, and it answers no card; the chat's next run reads it.
   */
  async postMessage(actor: Actor, chatId: string, input: PostMessageDto, options: ToldOf = {}): Promise<MessageDto> {
    const { chat, access } = await this.find(actor, chatId);
    // 403 with whom to ask for reply access, and their request (contracts/chat-sharing.md, "Requesting access").
    if (access === 'view') throw await this.accessRequests.cannotReply(chat, actor);
    const forPeople = input.answer === false;
    if (forPeople && input.agent) throw invalid('No agent answers a message with answer: false. Leave out agent, or answer.');
    const { attachments, about } = await this.namedIn(actor, chat, input);
    // My files reach a run only when its person chose it, signed in (contracts/product-api.md, "Runs and My files").
    if (input.agent?.myFiles && !isSignedIn(actor)) throw invalid('Only you, signed in, can let a run read your own My files.');
    const myFiles = input.agent?.myFiles === true || namesMyFiles({ attachments, about });
    const agentId = forPeople ? null : (input.agent?.id ?? chat.agentId ?? (await this.agentSettings.resolved(chat.workspaceId)).defaultAgent ?? null);
    const { message, run, waiting } = await this.dataSource.transaction(async (tx) => {
      let run: Run | null = null;
      // Two messages sent at once take turns here, so only one starts a run; so does a deletion.
      const locked = await tx.findOne(Chat, { where: { id: chat.id }, lock: { mode: 'pessimistic_write' } });
      if (!locked || locked.deletedAt) throw notFound('Chat not found.');
      // A lead waiting for the agents it started takes the message, and wakes with it: its own
      // person's, sent signed in, only. It acts with their access, accounts and budget, so anyone
      // else, and any API key or agent, finds the chat busy, as with a run at work
      // (contracts/agent-swarms.md, "Waiting and waking").
      const going = forPeople ? null : await this.runs.goingInChat(chat.id, tx);
      const waiting = going?.status === 'waiting_helpers' && going.startedBy === actor.userId && isSignedIn(actor) ? going : null;
      if (agentId && going && !waiting) {
        throw conflict('The agent is still working on the last message. Wait for it to finish, or stop it.');
      }
      const asked = options.cardAnswer ? await this.runs.usedBy(options.cardAnswer, tx) : null;
      const saved = await tx.save(
        tx.create(ChatMessage, {
          chatId: chat.id,
          role: 'user',
          content: input.content,
          attachments,
          about,
          forPeople: forPeople || null,
          authorUserId: actor.userId,
          authorName: displayName(actor),
          authorAgent: actorAgent(actor),
          ...(asked ? { sourceRoots: asked.roots, sourceUses: asked.sources, pluginUses: asked.plugins, sourceChats: asked.chats } : { sourceRoots: options.tellsOfRoots ?? null }),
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
            // The message's effort, else the chat's last (contracts/model-routing.md, "Effort"); prepare fills in the defaults.
            effort: input.agent?.effort ?? locked.effort ?? null,
            // A remote runner for this message's run only (contracts/remote-runners.md).
            where: input.agent?.where ?? null,
            chatId: chat.id,
            messageId: saved.id,
            myFiles,
            // Plan first, for this message's run (contracts/agent-runs.md, "Plan first").
            planFirst: input.agent?.planFirst === true,
            // Ask, for this message's run (contracts/agent-runs.md, "Ask").
            permissionMode: input.agent?.permissionMode ?? null,
            tellsOf: options.cardAnswer ?? null,
            tellsOfRoots: options.tellsOfRoots ?? null,
          },
          tx,
        );
        saved.runId = run.id;
        await tx.update(ChatMessage, { id: saved.id }, { runId: run.id });
      }
      // The database clock, like the timestamps it compares with. A named agent becomes the chat's.
      // So does a named effort: the chat's later runs keep it.
      await tx.update(Chat, { id: chat.id }, { updatedAt: () => 'now()', ...(input.agent ? { agentId: input.agent.id } : {}), ...(input.agent?.effort ? { effort: input.agent.effort } : {}) });
      // A chat its sender archived comes back to their list (contracts/product-api.md, "Pin, archive and delete").
      await tx.query(`UPDATE "chat_marks" SET "archived_at" = NULL WHERE "chat_id" = $1 AND "user_id" = $2 AND "archived_at" IS NOT NULL`, [chat.id, actor.userId]);
      await tx.query(`DELETE FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2 AND "pinned_at" IS NULL AND "archived_at" IS NULL`, [chat.id, actor.userId]);
      return { message: saved, run, waiting };
    });
    this.searchIndex.messagePosted(message.id);
    this.chatEvents.messagesChanged(chat);
    // A person's message opens or moves on the chat's memory window (contracts/memory.md, "Extraction").
    memoryActivity.happened({ kind: 'message', workspaceId: chat.workspaceId, chatId: chat.id });
    if (run) await this.runs.enqueue(run);
    // It is told what the message tells of as it wakes; the answer to its own card tells it nothing new.
    if (waiting && message.sourceRoots && options.cardAnswer !== waiting.id) await this.runs.tellOf(waiting.id, message.sourceRoots, { sources: message.sourceUses, accounts: message.pluginUses, chats: message.sourceChats });
    if (waiting) await this.waitingRuns.wake(waiting.id, { messageId: message.id, from: displayName(actor), text: await this.runs.wakingWords(waiting, actor, message) });
    // A message naming an open decision card answers it (contracts/agent-swarms.md, "Asking the person"); a card's own answer is one already, and one for people only is none.
    if (!options.cardAnswer && !forPeople) await this.chatAnswers
      .typed(actor, { chatId: chat.id, messageId: message.id, content: input.content, runId: (run as Run | null)?.id ?? waiting?.id ?? null })
      .catch((error: unknown) => this.logger.warn(`Chat ${chat.id}: a typed answer to a card was not recorded: ${String(error)}`));
    return toMessageDto(message);
  }

  // --- messages while an agent works (contracts/agent-runs.md, "Messages while a run works") --------

  /**
   * A message sent while a chat's agent works: `steer` reaches the agent after its current step,
   * `follow_up` after its current work, and the run goes on either way. Who may send is who may send
   * a chat message. Only the run's own person, signed in, puts words into it (it acts with their
   * access, accounts and budget, as with a waiting lead's wake): anyone else's message, and any
   * API key's, is held, and starts the chat's next run, for its sender as they sent it, when this
   * one ends. A run that has ended takes none: the message goes as the chat's next message, so it
   * isn't lost. A decision card the message names is answered when the agent gets it, not before.
   * `options`: as in `postMessage`.
   */
  async sendToRun(actor: Actor, runId: string, input: SendRunMessageDto, options: ToldOf = {}): Promise<MessageDto> {
    const { run: named } = await this.runs.findForActor(actor, runId);
    if (named.kind !== 'chat' || !named.chatId) throw invalid('Only a chat run takes messages while it works. Comment on its task instead.');
    const { chat, access } = await this.find(actor, named.chatId);
    if (access === 'view') throw await this.accessRequests.cannotReply(chat, actor);
    // As a chat message: My files reach a run only when its person chose it, signed in (contracts/product-api.md, "Runs and My files").
    if (input.agent?.myFiles && !isSignedIn(actor)) throw invalid('Only you, signed in, can let a run read your own My files.');
    const { attachments, about } = await this.namedIn(actor, chat, input);
    const { delivery, ...plain } = input;
    const sentWith: MessageSentWith = {
      agent: input.agent
        ? {
            id: input.agent.id,
            ...(input.agent.model ? { model: input.agent.model } : {}),
            ...(input.agent.where ? { where: input.agent.where } : {}),
            ...(input.agent.myFiles ? { myFiles: true } : {}),
            // Its effort and plan first, for a run it starts later (contracts/model-routing.md, "Effort"; contracts/agent-runs.md, "Plan first").
            ...(input.agent.effort ? { effort: input.agent.effort } : {}),
            ...(input.agent.planFirst ? { planFirst: true } : {}),
            // And Ask (contracts/agent-runs.md, "Ask").
            ...(input.agent.permissionMode ? { permissionMode: input.agent.permissionMode } : {}),
          }
        : null,
      apiKey: actor.apiKey ? { id: actor.apiKey.id, name: actor.apiKey.name } : null,
    };
    const taken = await this.dataSource.transaction(async (tx) => {
      // Messages sent at once, a run starting and a run's end take turns here.
      const locked = await tx.findOne(Chat, { where: { id: chat.id }, lock: { mode: 'pessimistic_write' } });
      if (!locked || locked.deletedAt) throw notFound('Chat not found.');
      const going = await this.runs.goingInChat(chat.id, tx);
      const mine = !!going && going.startedBy === actor.userId && isSignedIn(actor);
      // Nothing at work, or a lead waiting for its agents that its own person wakes: an ordinary message.
      if (!going || (mine && going.status === 'waiting_helpers')) return null;
      const into = mine ? going : null;
      // A run reads its person's own files only when it started with them: one it can't read is refused, never sent on unread.
      if (into && !into.myFiles && namesMyFiles({ attachments, about })) {
        throw invalid(
          "This run can't read your own My files: it started without them. Attach the file from a shared folder, or send this after the run, with My files on.",
        );
      }
      const saved = await tx.save(
        tx.create(ChatMessage, {
          chatId: chat.id,
          role: 'user',
          content: input.content,
          attachments,
          about,
          authorUserId: actor.userId,
          authorName: displayName(actor),
          authorAgent: actorAgent(actor),
          delivery,
          deliveryState: 'queued',
          sentWith,
          sourceRoots: options.tellsOfRoots ?? null,
          runId: into?.id ?? null,
        }),
      );
      await tx.update(Chat, { id: chat.id }, { updatedAt: () => 'now()' });
      await tx.query(`UPDATE "chat_marks" SET "archived_at" = NULL WHERE "chat_id" = $1 AND "user_id" = $2 AND "archived_at" IS NOT NULL`, [chat.id, actor.userId]);
      await tx.query(`DELETE FROM "chat_marks" WHERE "chat_id" = $1 AND "user_id" = $2 AND "pinned_at" IS NULL AND "archived_at" IS NULL`, [chat.id, actor.userId]);
      return { message: saved, into };
    });
    if (!taken) return this.postMessage(actor, chat.id, plain, options);
    const { message, into } = taken;
    this.searchIndex.messagePosted(message.id);
    this.chatEvents.messagesChanged(chat);
    memoryActivity.happened({ kind: 'message', workspaceId: chat.workspaceId, chatId: chat.id });
    if (into) {
      // Saved already: a control that can't go out now reaches the run from its context, or its end.
      await this.runs.deliverMessage(into, message).catch((error: unknown) => this.logger.warn(`Run ${into.id}: a message for it wasn't sent on: ${String(error)}`));
      // Once its words are on their way: a call that waits for an answer to what they are about waits no longer (contracts/plugins.md, "A message about a card").
      if (message.about) {
        await this.aboutKinds.sentTo(message.about, into).catch((error: unknown) => this.logger.warn(`Run ${into.id}: its call waits on, with a message about it sent: ${String(error)}`));
      }
    }
    return toMessageDto(message);
  }

  /**
   * Takes back a message sent while an agent works, before the agent has it: its sender only. It
   * leaves every list, history and search, and never answers a card. `409` once the agent has it.
   */
  async removeQueued(actor: Actor, chatId: string, messageId: string): Promise<void> {
    const { chat } = await this.find(actor, chatId);
    if (!isUuid(messageId)) throw notFound('Message not found.');
    const removed = await this.dataSource.transaction(async (tx) => {
      await tx.findOne(Chat, { where: { id: chat.id }, lock: { mode: 'pessimistic_write' } });
      const message = await tx.findOne(ChatMessage, { where: { id: messageId, chatId: chat.id, deliveryState: Not('removed') } });
      if (!message?.deliveryState) throw notFound('Message not found.');
      if (message.authorUserId !== actor.userId) throw forbidden('Only its sender can take a queued message back.');
      if (message.deliveryState === 'delivered') throw conflict('The agent has it already.');
      await tx.update(ChatMessage, { id: message.id }, { deliveryState: 'removed' });
      return message;
    });
    this.chatEvents.messagesChanged(chat);
    if (removed.runId) {
      await this.runs.dropMessage(removed.runId, removed.id).catch((error: unknown) => this.logger.warn(`Run ${removed.runId}: a removed message wasn't dropped: ${String(error)}`));
    }
  }

  /**
   * The agent got a message sent while it worked (`message.delivered`, stored): a decision card the
   * message names is answered now, as by its sender (contracts/agent-swarms.md, "Asking the person").
   * Safe to repeat: an answered card isn't answered again.
   */
  private async answeredOnDelivery(event: StoredRunEvent): Promise<void> {
    const messageId = typeof event.data.messageId === 'string' && isUuid(event.data.messageId) ? event.data.messageId : null;
    if (!messageId) return;
    const message = await this.messages.findOne({ where: { id: messageId, runId: event.runId, deliveryState: 'delivered' } });
    if (message) await this.answerCard(message);
  }

  /** A delivered message, as its sender typed it, answers a decision card it names. */
  private async answerCard(message: ChatMessage): Promise<void> {
    if (!message.authorUserId) return;
    const sender: Actor = { userId: message.authorUserId, name: message.authorName, email: '', image: null, apiKey: null, activeWorkspaceId: null };
    await this.chatAnswers
      .typed(sender, { chatId: message.chatId, messageId: message.id, content: message.content, runId: message.runId })
      .catch((error: unknown) => this.logger.warn(`Chat ${message.chatId}: a typed answer to a card was not recorded: ${String(error)}`));
  }

  /**
   * A chat run ended: the chat's messages still waiting go on, each once, in the order they were
   * sent (contracts/agent-runs.md, "Messages while a run works").
   * - A move's stop: the run that carries it on takes them (RunsService.handOffMessages), not this.
   * - A run going in the chat by then (another started as this one ended): the ended run's own
   *   messages, sent signed in by that run's person, go into it. Held messages keep their turn.
   * - A run someone stopped takes its own queued messages with it: they stay as plain messages.
   * - Else the oldest held sender's messages in a row, sent the same way, start the chat's next run,
   *   acting for them as they sent it (`sentWith`); the rest wait for its end.
   * A refusal (a spent budget, an agent turned off) leaves the batch as plain messages; a passing
   * failure (5xx) throws, so the hook tries again. Safe to repeat: the chat's lock and each
   * message's state decide, so a retry never moves a message twice or ahead of its turn.
   */
  private async settleQueued(event: RunEndedEvent): Promise<void> {
    if (event.kind !== 'chat' || !event.chatId) return;
    const chatId = event.chatId;
    const stops: Array<{ data: Record<string, unknown> }> = await this.dataSource.query(
      `SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.stopped' ORDER BY "seq" DESC LIMIT 1`,
      [event.runId],
    );
    if (event.status === 'stopped' && movedStop(stops[0]?.data)) return;
    const settled = await this.dataSource.transaction(async (tx) => {
      const chat = await tx.findOne(Chat, { where: { id: chatId }, lock: { mode: 'pessimistic_write' } });
      if (!chat || chat.deletedAt) return null;
      let queued = await tx.find(ChatMessage, { where: { chatId, deliveryState: 'queued', role: 'user' }, order: { createdAt: 'ASC', id: 'ASC' }, take: 200 });
      if (!queued.length) return null;
      const going = await this.runs.goingInChat(chatId, tx);
      if (going) {
        if (going.status === 'waiting_helpers') return null;
        const moved = queued.filter((message) => message.runId === event.runId && message.authorUserId === going.startedBy && sentSignedIn(message));
        if (moved.length) await tx.update(ChatMessage, { id: In(moved.map((message) => message.id)) }, { runId: going.id });
        return { moved: moved.map((message) => Object.assign(message, { runId: going.id })), into: going, started: null, batch: [] as ChatMessage[] };
      }
      const offsets = new Offsets();
      const at = (id: string, set: string, params: unknown[] = []) =>
        tx.query(`UPDATE "chat_messages" SET ${set}, "created_at" = now() + make_interval(secs => $1::double precision / 1000) WHERE "id" = $2`, [offsets.take(), id, ...params]);
      // A stop stops what was queued for the run too: those stay in the chat as said, after the
      // run, and start nothing. Anyone else's held messages go on.
      if (event.status === 'stopped') {
        for (const message of queued.filter((message) => message.runId === event.runId)) {
          await at(message.id, `"delivery_state" = NULL, "delivery" = NULL`);
        }
        queued = queued.filter((message) => message.runId !== event.runId);
      }
      while (queued.length) {
        const batch = nextBatch(queued);
        queued = queued.slice(batch.length);
        const run = await this.startFrom(tx, chat, batch);
        if (!run) {
          for (const message of batch) await at(message.id, `"delivery_state" = NULL, "delivery" = NULL`);
          continue;
        }
        // They enter the conversation now, in the order they were sent, as the run's message and those after it.
        for (const message of batch) {
          await at(message.id, `"run_id" = $3, "delivery_state" = 'delivered', "started_run_id" = $3`, [run.id]);
          Object.assign(message, { runId: run.id, deliveryState: 'delivered', startedRunId: run.id });
        }
        await tx.update(Chat, { id: chatId }, { updatedAt: () => 'now()' });
        return { moved: [], into: null, started: run, batch };
      }
      return null;
    });
    if (!settled) return;
    if (settled.started) {
      await this.runs.enqueue(settled.started);
      // They reached the new run as its instruction: a card they name is answered now.
      for (const message of settled.batch) await this.answerCard(message);
    }
    for (const message of settled.moved) await this.runs.deliverMessage(settled.into!, message);
  }

  /**
   * Starts the chat's next run for a batch of held messages, as `POST /v1/chats/:chatId/messages`
   * would have for its first one: its sender, signed in or with the same API key (still valid), their
   * agent choice and place, My files only as they chose it. Null when the sender can't, or the run is
   * refused (logged); a passing failure throws.
   */
  private async startFrom(tx: EntityManager, chat: Chat, batch: ChatMessage[]): Promise<Run | null> {
    const first = batch[0]!;
    const author = first.authorUserId;
    const user = author ? await tx.findOne(User, { where: { id: author } }) : null;
    const reader = user ? await this.readers.find(chat.id, user.id) : null;
    const member = user ? await this.access.isMember(chat.workspaceId, user.id) : false;
    // A sender who left the workspace, or can only read the chat now: their messages stay as plain messages.
    if (!user || !member || !reader?.access || reader.access === 'view') return null;
    const key = first.sentWith?.apiKey ?? null;
    let apiKey: Actor['apiKey'] = null;
    if (key) {
      // The key it came with, if it still works for its person here: its own context, never theirs signed in.
      const rows: Array<{ name: string | null }> = await tx.query(
        `SELECT "name" FROM "api_keys" WHERE "id" = $1 AND "reference_id" = $2 AND COALESCE("enabled", true)
           AND ("expires_at" IS NULL OR "expires_at" > now()) AND "metadata" IS NOT NULL AND ("metadata"::jsonb ->> 'workspaceId') = $3`,
        [key.id, user.id, chat.workspaceId],
      );
      if (!rows[0]) {
        this.logger.warn(`Chat ${chat.id}: messages sent with an API key that no longer works start no run.`);
        return null;
      }
      apiKey = { id: key.id, name: rows[0].name ?? key.name, workspaceId: chat.workspaceId };
    }
    const actor: Actor = { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey, activeWorkspaceId: chat.workspaceId };
    const choice = nextRunChoice(batch);
    const agentId = choice.agentId ?? chat.agentId ?? (await this.agentSettings.resolved(chat.workspaceId)).defaultAgent ?? null;
    if (!agentId) return null;
    try {
      return await this.runs.create(
        {
          workspaceId: chat.workspaceId,
          kind: 'chat',
          startedBy: actor,
          instruction: batchInstruction(batch),
          agent: agentId,
          model: choice.model,
          // The message's effort, else the chat's last, as a message sent then would have had it.
          effort: choice.effort ?? chat.effort ?? null,
          where: (choice.where as RunWhere | null) ?? null,
          chatId: chat.id,
          messageId: first.id,
          myFiles: choice.myFiles,
          planFirst: choice.planFirst,
          permissionMode: choice.permissionMode,
          tellsOfRoots: [...new Set(batch.flatMap((message) => message.sourceRoots ?? []))],
        },
        tx,
      );
    } catch (error) {
      // A passing failure (a service down, 5xx) leaves them queued: the hook tries again. A refusal
      // (a spent budget, an agent turned off, a place the key may not use) leaves plain messages.
      if (!refusedStart(error)) throw error;
      this.logger.warn(`Chat ${chat.id}: messages sent while an agent worked couldn't start the next run: ${error.message}`);
      return null;
    }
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
   * attachments, things its messages are about, steps and agent messages used each (and so will be
   * hidden from them). Advice for the chat's creator before sharing: hiding happens whenever
   * someone reads, whatever this said.
   */
  async shareCheck(actor: Actor, chatId: string, userIds: string[]): Promise<ShareCheckResultDto> {
    const { chat, access } = await this.find(actor, chatId);
    if (access !== 'owner') throw forbidden("Only the chat's creator can share it.");
    const people = [...new Set(userIds)];
    await this.requireMembers(chat.workspaceId, people);
    const teams = await this.shareRoots.teams(chat.workspaceId);
    const abouts = await this.chatUses.abouts(chat, actor.userId);
    const used = await this.chatUses.roots(chat, teams, abouts);
    const sources = await this.sourceUses.sources(chat.workspaceId);
    const looks = sources.length ? await this.chatUses.sources(chat, sources, abouts) : [];
    const accounts = await this.pluginUses.accounts(chat.workspaceId);
    const calls = await this.chatUses.accounts(chat, abouts);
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
    const reader = { userId, name: '', email: '', image: null, apiKey: null, activeWorkspaceId: chat.workspaceId };
    const [active, counts, marks, leads, focuses] = await Promise.all([
      this.runs.activeInChats([chat.id]),
      this.memberCounts([chat.id]),
      this.marksOf(chat.id, userId),
      this.chatLeads.of(reader, chat.workspaceId, [chat.id]),
      this.focuses.shown(chat.workspaceId, userId, [chat.focusId]),
    ]);
    return toChatDto(
      chat,
      { access, memberCount: counts.get(chat.id) ?? 0, ...marks, canDelete: canDeleteChat(access, role) },
      active.get(chat.id) ?? null,
      leads.get(chat.id) ?? null,
      (chat.focusId && focuses.get(chat.focusId)) || null,
    );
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
   * What a message names: its attachments, and what it is about (contracts/product-api.md, "What a
   * message is about"), whose file is attached too, so all that reads attachments has it.
   */
  private async namedIn(actor: Actor, chat: Chat, input: Pick<CreateMessageDto, 'attachments' | 'about'>): Promise<{ attachments: MessageAttachment[]; about: StoredAbout | null }> {
    const attachments = await this.attachmentsOf(actor, chat, input.attachments ?? []);
    const about = input.about ? await this.aboutOf(actor, chat, input.about) : null;
    const file = about?.file;
    if (file && attachments.length < MAX_ATTACHMENTS && !attachments.some((attachment) => attachment.nodeId.toLowerCase() === file.nodeId.toLowerCase())) {
      attachments.push({ ...file, about: true });
    }
    return { attachments, about };
  }

  /**
   * The thing a message is about, by its kind's rules, as it is kept. The caller must be able to
   * open it: 400 otherwise, the same whether it is out of their reach, gone or never was. Its id
   * isn't said back: a table's has its name, and a request's answer can go to someone else.
   */
  private async aboutOf(actor: Actor, chat: Chat, input: MessageAboutInputDto): Promise<StoredAbout> {
    const thing = await this.aboutKinds.resolve(input.kind, input.id, { actor, workspaceId: chat.workspaceId, chat });
    if (!thing) throw invalid("A message can be about only what you can open, and you can't open this.");
    return storedAbout(input.kind, thing, input.parts ?? []);
  }

  /** A file or folder a message is about: whatever its sender could attach. */
  private async aboutFile(id: string, { actor, workspaceId, chat }: AboutPerson): Promise<AboutThing | null> {
    if (!isUuid(id)) return null;
    try {
      const found = await (await this.fileFinder(actor, chat))(id.toLowerCase());
      if (!found) return null;
      const file = await this.ownedBySender(actor, workspaceId, found);
      const place = file.myFile || file.chatFile ? null : await this.placeOf(found);
      return { id: file.nodeId, name: found.node.name, file, ...(place ? { rule: { ...place } } : {}), uses: fileUses(file) };
    } catch (error) {
      if (error instanceof StorageError && error.unavailable) throw storageUnavailable();
      if (error instanceof StorageError && error.status === 403) return null;
      throw error;
    }
  }

  /** The team folder each of these folders is in now, by storage. One it can't tell of is in none. */
  private async folderRootsNow(workspaceId: string, folderIds: readonly string[]): Promise<Map<string, string>> {
    const roots = new Map<string, string>();
    const ids = [...new Set(folderIds)];
    if (!ids.length) return roots;
    try {
      const storage = await this.taskStorage.forIndex(workspaceId);
      for (let i = 0; i < ids.length; i += FOLDERS_AT_ONCE) {
        const nodes = await Promise.all(ids.slice(i, i + FOLDERS_AT_ONCE).map((id) => storage.node(id)));
        for (const node of nodes) if (node && !isPrivateRootId(node.rootId)) roots.set(node.id, node.rootId);
      }
    } catch (error) {
      this.logger.warn(`The folders messages are about were not found: ${String(error)}`);
    }
    return roots;
  }

  /** What tells where a file in a team's folder, or a design or project there, is later (lib/about-files.ts). */
  private async placeOf({ node, tree }: FoundFile): Promise<FilePlace | null> {
    const markers = node.kind === 'folder' ? await Promise.all([MANIFEST_FILE, PROJECT_FILE_NAME].map((name) => tree.resolve(`${node.path}/${name}`))) : [];
    const marker = markers.find((file) => file?.kind === 'file');
    if (node.kind === 'folder' && !marker) return null;
    const followed = marker?.id ?? node.id;
    const known = (await fileRootsNow(this.query, [followed])).has(followed);
    return { ...(marker ? { marker: marker.id } : {}), ...(known ? KNOWN_FILE : { since: Date.now() }) };
  }

  /**
   * What someone shared with the sender is kept as a file of their own (contracts/person-shares.md,
   * "Agents"): the run starts with it in reach, and it and what comes of it are theirs alone.
   */
  private async ownedBySender(actor: Actor, workspaceId: string, { node, attachment }: FoundFile): Promise<MessageAttachment> {
    if (attachment.chatFile || attachment.myFile || !isPrivateRootId(node.rootId)) return attachment;
    const mine = (await this.myFiles.rootOf(workspaceId, actor.userId)) ?? (await this.myFiles.ensure(workspaceId, { userId: actor.userId, name: displayName(actor) }));
    return { nodeId: attachment.nodeId, rootId: mine, myFile: factsOf(node) };
  }

  /**
   * The attachments with the share root each is in, so readers who can't open that folder get
   * them hidden. The caller must be able to open each one (400 otherwise).
   */
  private async attachmentsOf(actor: Actor, chat: Chat, attached: Array<{ nodeId: string }>): Promise<MessageAttachment[]> {
    if (!attached.length) return [];
    try {
      const find = await this.fileFinder(actor, chat);
      return await Promise.all(
        attached.map(async ({ nodeId }): Promise<MessageAttachment> => {
          const found = await find(nodeId);
          if (!found) throw invalid(`You can attach only files and folders you can open; ${nodeId} isn't one.`);
          return found.attachment;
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

  /** Looks files and folders up as this person opens them: each with its attachment as it is kept; null when they can't open it. */
  private async fileFinder(actor: Actor, chat: Chat): Promise<(nodeId: string) => Promise<FoundFile | null>> {
    const workspaceId = chat.workspaceId;
    // The chat's own files first (pasted and dropped: its private root), then the person's folders,
    // their own My files among them when they are signed in (contracts/product-api.md, "Runs and My files").
    const chatFiles = chat.filesRootId
      ? this.storage.withToken((await this.storageAccess.issueRoots(actor, workspaceId, { [chat.filesRootId]: ['list', 'read'] })).token)
      : null;
    const signedIn = isSignedIn(actor);
    const mine = signedIn ? await this.myFiles.rootOf(workspaceId, actor.userId) : null;
    let person: StorageSession | null = null;
    return async (nodeId) => {
      const own = chatFiles ? await chatFiles.node(nodeId) : null;
      if (own) return { node: own, attachment: { nodeId, rootId: own.rootId, chatFile: factsOf(own) }, tree: chatFiles! };
      person ??= this.storage.withToken((await this.storageAccess.issue(actor, workspaceId, undefined, signedIn ? { myFiles: 'read' } : {})).token);
      const node = await person.node(nodeId);
      if (!node) return null;
      return { node, attachment: { nodeId, rootId: node.rootId, ...(mine && node.rootId === mine ? { myFile: factsOf(node) } : {}) }, tree: person };
    };
  }

  /** Of these messages of a chat, by id, the ones no agent wrote (a routine's, GitHub's, Otterflo's in a person's name) that are hidden from a reader of it. */
  async hiddenNews(actor: Actor, workspaceId: string, messageIds: readonly string[]): Promise<Set<string>> {
    const asked = { id: In([...messageIds]), role: 'user' as const };
    const news = await this.messages.findBy([{ ...asked, authorAgent: Not(IsNull()) }, { ...asked, sourceRoots: Not(IsNull()) }]);
    return new Set((await this.shownTo(actor, workspaceId, news)).filter((message) => message.hidden).map((message) => message.id));
  }

  /** Messages as one reader sees them: hidden parts per their access now. */
  private async shownTo(actor: Actor, workspaceId: string, messages: ChatMessage[]): Promise<MessageDto[]> {
    if (!messages.length) return [];
    const { userId } = actor;
    const teams = await this.shareRoots.teams(workspaceId);
    const reader = await this.shareRoots.reader(workspaceId, userId, teams, messages[0]?.chatId);
    const legacy = await this.legacyRoots(workspaceId, messages, teams);
    const sources = await this.sourceUses.sources(workspaceId);
    const sourceReader = await this.sourceUses.reader(workspaceId, userId, sources);
    const legacySources = await this.legacySources(workspaceId, messages, sources);
    const plugins = await this.pluginUses.reader(workspaceId, userId);
    // The chats its answers opened as chats quoted: each reader must be able to read them (contracts/chat-sharing.md).
    const chats = await readableChats(this.query, workspaceId, userId, messages.flatMap((message) => message.sourceChats ?? []));
    // What the messages are about: whether this reader could open each now, one lookup per kind (contracts/product-api.md, "What a message is about").
    const about = messages.filter((message) => message.role === 'user' && message.about);
    const seen = about.length
      ? await this.aboutKinds.visible(
          about.map((message) => ({ about: message.about!, own: message.authorUserId === userId && isSignedIn(actor) })),
          { workspaceId, userId, roots: reader, sources: sourceReader, accounts: plugins },
        )
      : [];
    const open = new Set(about.filter((_message, at) => seen[at]).map((message) => message.id));
    return messages.map((message) => shownMessage(message, reader, userId, legacy, sourceReader, legacySources, plugins, chats, open.has(message.id)));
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
   * Agents' messages saved before chats could be shared have no roots on record, nor has GitHub's
   * news from before they were kept with it: they count as using every folder the person they were
   * written for can open now.
   */
  private async legacyRoots(workspaceId: string, messages: ChatMessage[], teams: readonly TeamRoot[]): Promise<Map<string, string[]>> {
    const people = [
      ...new Set(messages.filter((m) => ((m.role === 'assistant' && m.sourceRoots === null) || unplacedNews(m)) && m.authorUserId).map((m) => m.authorUserId!)),
    ];
    const roots = await Promise.all(people.map((person) => this.shareRoots.rootsOf(workspaceId, person, teams)));
    return new Map(people.map((person, index) => [person, roots[index]!]));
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
  /** Of the chats these messages quoted, those the reader can read. */
  chats: ReadonlySet<string>,
  /** Whether the reader could open what the message is about. */
  aboutOpen: boolean,
): MessageDto {
  const dto = { ...toMessageDto(message), about: null };
  const personRoots = (message.authorUserId && legacy.get(message.authorUserId)) || [];
  if (message.role === 'assistant') {
    const roots = messageRoots(message.sourceRoots, personRoots);
    const uses = messageUses(message.sourceUses, (message.authorUserId && legacySources.get(message.authorUserId)) || []);
    const quoted = hiddenChats(message.sourceChats, chats);
    const as = readerOfMessage(message, reader, readerId);
    const byPlaces = hiddenBy(roots, uses, as, sources, { accounts: message.pluginUses ?? [], reader: plugins });
    const hidden = byPlaces || quoted.length ? { sources: [...(byPlaces?.sources ?? []), ...quoted], dataSources: byPlaces?.dataSources ?? [], ...(byPlaces?.plugins ? { plugins: byPlaces.plugins } : {}) } : null;
    if (hidden) return { ...dto, content: '', attachments: [], hidden: true, ...hidden, report: reportFor(message.report, true) };
    // A post's attachments follow the attachment rule too (their folders are among its roots already).
    return { ...dto, attachments: (message.attachments ?? []).map((attachment) => attachmentFor(attachment, as, false)) };
  }
  // A routine's message about a plugin event: the account's, as what followed it (contracts/routines.md, "Plugin").
  // GitHub's about a pull request: its repo's folder's (contracts/github.md, "Watching a pull request").
  // One Otterflo wrote in a person's name: what it tells of (`ToldOf`).
  const news = newsHiddenBy(message, personRoots, reader, sources, plugins, chats);
  if (news) return { ...dto, content: newsLine(message), attachments: [], hidden: true, ...news };
  const attachments = (message.attachments ?? []).flatMap((attachment) => {
    const shown = attachmentFor(attachment, reader, message.authorUserId === readerId);
    // The file it is about, which nobody attached: a reader who can't open it isn't told that it was a file, or whose.
    return attachment.about && (!aboutOpen || 'hidden' in shown) ? [] : [shown];
  });
  return { ...dto, attachments, about: aboutFor(message.about, aboutOpen, message.authorUserId === readerId) };
}

/** What a reader gets in place of a message no agent wrote that is hidden from them: what it was, in one line. */
function newsLine(message: ChatMessage): string {
  const agent = message.authorAgent?.id;
  if (agent === GITHUB_AGENT.id) return 'News from GitHub about a pull request, hidden from you';
  return agent === ROUTINE_AGENT_ID ? (startedByOf(message.content) ?? 'Started by a plugin event') : HIDDEN_WORDS;
}
