import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { RunFileChange } from '../../runs/lib/run-types.js';
import { filesNow } from '../../search/lib/files-now.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import type { ChatWorkDto } from '../dto/chat-work.dto.js';
import { readBranchWork } from '../lib/branch-work.js';
import { chatWork, type FileRun, type WorkReader } from '../lib/chat-work.js';
import { lastMessages } from '../lib/last-message.js';
import { ChatsService } from './chats.service.js';

/** Of each chat, the newest runs that changed files: the first with a file the reader can open counts. */
const RUNS_PER_CHAT = 3;
/** Files of one run, at most: as many as are counted once it ends (RunChangesService). */
const FILES_PER_RUN = 200;
/** A run is counted a moment after its end. One that still isn't after this long never will be, and what is at its paths by now isn't known. */
const COUNTED_WITHIN_MINUTES = 10;

interface FileRunRow {
  chat_id: string;
  started_by: string;
  created_at: Date;
  changed_files: string[];
  files: Array<Pick<RunFileChange, 'nodeId' | 'added' | 'removed'>> | null;
  missing: string[] | null;
}

/**
 * What each of a person's chats is about and what it changed, and in the ones with other people the
 * newest message someone typed (contracts/product-api.md, "What chats are about"), beside their chat
 * list and with the same chats. The same few queries for one chat and for a full list.
 */
@Injectable()
export class ChatWorkService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly chats: ChatsService,
    private readonly shareRoots: ShareRootsService,
  ) {}

  async list(actor: Actor, workspaceId: string): Promise<ChatWorkDto> {
    // The list says which chats are the caller's to read, and each one's focus as they may see it.
    const chats = await this.chats.list(actor, workspaceId);
    if (!chats.length) return { items: [] };
    const ids = chats.map((chat) => chat.id);
    const teams = await this.shareRoots.teams(workspaceId);
    const folders = await this.shareRoots.reader(workspaceId, actor.userId, teams);
    const open = teams.filter((team) => folders.canOpen(team.rootId));
    const query = (sql: string, params: unknown[]) => this.read(sql, params);
    const [branches, runs, typed] = await Promise.all([
      readBranchWork(query, { workspaceId, rootIds: open.map((team) => team.rootId), readableChatIds: ids, of: { chatIds: ids } }),
      this.fileRuns(ids),
      // Only where someone else reads along: alone, what was typed last is the reader's own.
      lastMessages(query, chats.filter((chat) => chat.memberCount > 0).map((chat) => chat.id)),
    ]);
    const reader: WorkReader = {
      userId: actor.userId,
      signedIn: !actor.apiKey && !actor.run && !actor.connection,
      folders,
      teamOfRoot: new Map(open.map((team) => [team.rootId, team.id])),
      files: await filesNow(query, workspaceId, runs.flatMap((run) => run.counted?.files.map((file) => file.nodeId) ?? []), open.map((team) => team.rootId)),
    };
    const branchesOf = byChat(branches);
    const runsOf = byChat(runs);
    return {
      items: chats.flatMap((chat) => {
        const work = chatWork(chat, { branches: branchesOf.get(chat.id) ?? [], runs: runsOf.get(chat.id) ?? [] }, reader);
        const lastMessage = typed.get(chat.id) ?? null;
        return work || lastMessage ? [{ chatId: chat.id, about: null, changes: null, pullRequest: null, ...work, lastMessage }] : [];
      }),
    };
  }

  /**
   * One read of a few rows for each of many chats, without Postgres's compiler: it compiles a query
   * it expects to be long, and for these that takes far longer than the reading.
   */
  private read<Rows>(sql: string, params: unknown[]): Promise<Rows> {
    return this.dataSource.transaction(async (tx) => {
      await tx.query('SET LOCAL jit = off');
      return tx.query(sql, params) as Promise<Rows>;
    });
  }

  /** Each chat's newest finished runs that changed files, newest first. */
  private async fileRuns(chatIds: readonly string[]): Promise<Array<FileRun & { chatId: string }>> {
    const rows: FileRunRow[] = await this.read(
      `SELECT r.*
       FROM unnest($1::uuid[]) AS c("id")
       CROSS JOIN LATERAL (
         SELECT r."chat_id", r."started_by", r."created_at", r."file_changes"->'files' AS "files",
                jsonb_path_query_array(COALESCE(r."file_changes"->'missing', '[]'), '$[0 to ${FILES_PER_RUN - 1}]') AS "missing",
                CASE WHEN r."file_changes" IS NULL THEN jsonb_path_query_array(r."changed_files", '$[0 to ${FILES_PER_RUN - 1}]') ELSE '[]' END AS "changed_files"
         FROM "runs" r
         WHERE r."chat_id" = c."id" AND r."finished_at" IS NOT NULL AND r."changed_files" <> '[]'::jsonb
           AND (r."file_changes" IS NOT NULL OR r."finished_at" > now() - interval '${COUNTED_WITHIN_MINUTES} minutes')
         ORDER BY r."created_at" DESC
         LIMIT ${RUNS_PER_CHAT}
       ) r`,
      [chatIds],
    );
    return rows
      .map((row) => ({
        chatId: row.chat_id,
        startedBy: row.started_by,
        createdAt: new Date(row.created_at),
        counted: row.files ? { files: row.files, missing: row.missing ?? [] } : null,
        changedFiles: row.changed_files,
      }))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
}

/** Rows by their chat, each chat's in the order given. */
function byChat<T extends { chatId: string | null }>(rows: readonly T[]): Map<string | null, T[]> {
  const grouped = new Map<string | null, T[]>();
  for (const row of rows) {
    const same = grouped.get(row.chatId);
    if (same) same.push(row);
    else grouped.set(row.chatId, [row]);
  }
  return grouped;
}
