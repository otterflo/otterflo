import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { BUILT_IN_AGENT_ID } from '../../runs/lib/agents-catalog.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { linkCitations } from '../lib/citations.js';
import type { AnswerSource } from './answer-sources.service.js';
import { KeptAnswersService } from './kept-answers.service.js';

/** A chat's title from the thread's first question. */
const TITLE_CHARS = 80;
const OTTERFLO = { id: 'otterflo', name: 'Otterflo' };

/** Who may read the answer, as any agent message records it (contracts/chat-sharing.md). */
export interface AnswerReach {
  /** Share roots its sources are in; null when a chat source's message has none on record (it counts as every folder its person opens). */
  sourceRoots: string[] | null;
  /** Data source uses of its chat sources' messages; null when one has none on record. */
  sourceUses: string[] | null;
  pluginUses: string[];
  /** The chats it quoted: its chat sources', and those their messages quoted in turn. A reader who can't read one gets it hidden. */
  sourceChats: string[];
}

/** A chat source's message as Open as chat reads its record. */
interface SourceMessage {
  id: string;
  role: string;
  source_roots: string[] | null;
  source_uses: string[] | null;
  plugin_uses: string[];
  source_chats?: string[] | null;
}

/** What an answer drew on: its file and task sources' roots, and its chat sources' messages' own records. */
export function reachOf(sources: readonly AnswerSource[], messages: ReadonlyArray<SourceMessage>): AnswerReach {
  const roots = new Set<string>();
  const chats = new Set<string>();
  const uses = new Set<string>();
  const plugins = new Set<string>();
  let legacyRoots = false;
  let legacyUses = false;
  for (const source of sources) {
    if ((source.kind === 'file' || source.kind === 'task') && source.rootId) roots.add(source.rootId);
    if (source.kind === 'chat' && source.chatId) chats.add(source.chatId);
  }
  for (const message of messages) {
    for (const account of message.plugin_uses ?? []) plugins.add(account);
    for (const chat of message.source_chats ?? []) chats.add(chat);
    if (message.role !== 'assistant') continue;
    if (message.source_roots === null) legacyRoots = true;
    else for (const root of message.source_roots) roots.add(root);
    if (message.source_uses === null) legacyUses = true;
    else for (const use of message.source_uses) uses.add(use);
  }
  return { sourceRoots: legacyRoots ? null : [...roots].sort(), sourceUses: legacyUses ? null : [...uses].sort(), pluginUses: [...plugins].sort(), sourceChats: [...chats].sort() };
}

/**
 * Open as chat (contracts/search.md, "Open as chat"): the answer's thread as a chat of the
 * person's, with the built-in agent, each answer an agent message that keeps who may read it.
 */
@Injectable()
export class AnswerChatsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly chats: ChatsService,
    private readonly kept: KeptAnswersService,
    private readonly searchIndex: SearchIndexService,
  ) {}

  /** The chat, made now (`created`) or before; 404 for anyone but the answer's person, or once it isn't kept. */
  async open(actor: Actor, workspaceId: string, answerId: string): Promise<{ chatId: string; created: boolean }> {
    await this.access.membership(actor, workspaceId);
    if (!isUuid(answerId)) throw notFound('Answer not found.');
    const rows: Array<{ chat_id: string | null; deleted: boolean }> = await this.dataSource.query(
      `SELECT a."chat_id", c."deleted_at" IS NOT NULL AS "deleted" FROM "search_answers" a LEFT JOIN "chats" c ON c."id" = a."chat_id"
       WHERE a."id" = $1 AND a."workspace_id" = $2 AND a."user_id" = $3`,
      [answerId, workspaceId, actor.userId],
    );
    const row = rows[0];
    if (!row) throw notFound('Answer not found.');
    if (row.chat_id && !row.deleted) return { chatId: row.chat_id, created: false };
    const thread = await this.kept.thread(answerId, { workspaceId, userId: actor.userId });
    if (!thread) throw notFound('This answer is no longer kept. Ask again.');

    const title = Array.from(thread[0]!.question.replace(/\s+/g, ' ').trim()).slice(0, TITLE_CHARS).join('');
    const chat = await this.chats.create(actor, workspaceId, { title });
    const messageIds = thread.flatMap((turn) => turn.sources.filter((source) => source.kind === 'chat' && source.messageId).map((source) => source.messageId!));
    const records: SourceMessage[] = messageIds.length
      ? await this.dataSource.query(`SELECT "id", "role", "source_roots", "source_uses", "plugin_uses", "source_chats" FROM "chat_messages" WHERE "id" = ANY($1::uuid[])`, [messageIds])
      : [];
    const written: string[] = [];
    await this.dataSource.transaction(async (tx) => {
      await tx.query(`UPDATE "chats" SET "agent_id" = $2 WHERE "id" = $1`, [chat.id, BUILT_IN_AGENT_ID]);
      // One moment per message, so the chat reads in the thread's order.
      let at = Date.now();
      const insert = async (values: unknown[]) => {
        const inserted: Array<{ id: string }> = await tx.query(
          `INSERT INTO "chat_messages" ("chat_id", "role", "content", "attachments", "author_name", "author_agent", "author_user_id", "source_roots", "source_uses", "plugin_uses", "source", "model", "created_at", "source_chats")
           VALUES ($1, $2, $3, '[]', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING "id"`,
          values,
        );
        written.push(inserted[0]!.id);
      };
      for (const turn of thread) {
        await insert([chat.id, 'user', turn.question, displayName(actor), null, actor.userId, null, null, '{}', null, null, new Date(at++), '{}']);
        const reach = reachOf(turn.sources, records.filter((record) => turn.sources.some((source) => source.messageId === record.id)));
        await insert([
          chat.id,
          'assistant',
          linkCitations(turn.text, turn.sources.map((source) => ({ n: source.n, title: source.title, url: source.url }))),
          OTTERFLO.name,
          JSON.stringify(OTTERFLO),
          actor.userId,
          reach.sourceRoots,
          reach.sourceUses,
          reach.pluginUses,
          'final_answer',
          JSON.stringify(turn.model),
          new Date(at++),
          reach.sourceChats,
        ]);
      }
      await tx.query(`UPDATE "search_answers" SET "chat_id" = $2 WHERE "id" = $1`, [answerId, chat.id]);
    });
    await this.searchIndex.indexMessages({ ids: written }).catch(() => undefined);
    return { chatId: chat.id, created: true };
  }
}
