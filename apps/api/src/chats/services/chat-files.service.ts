import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, forbidden, notFound } from '../../common/lib/errors.js';
import { ChatReadersService } from '../../sharing/services/chat-readers.service.js';
import { StorageInternalClient } from '../../storage/services/storage-internal.client.js';
import type { RootGrants } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { FROM_CHATS_LIMIT, fromChatsFolderNames } from '../../my-files/lib/my-files.js';
import type { ChatFilesTokenDto, FromChatsTokenDto } from '../dto/chats.dto.js';
import type { Chat } from '../entities/chat.entity.js';
import { chatFilesRootName, privateRootId } from '../lib/chat-files.js';

/**
 * A chat's own files (contracts/product-api.md, "Pasting and dropping files into a message"): the
 * pasted and dropped ones live in a private share root of the chat's (contracts/access-token.md,
 * "Private roots"), made with the first one. Its access is exactly the chat's: a token naming only
 * that root, for its creator and its members, never for anyone else.
 */
@Injectable()
export class ChatFilesService {
  private readonly logger = new Logger(ChatFilesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly readers: ChatReadersService,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly internal: StorageInternalClient,
  ) {}

  /**
   * `POST /v1/chats/:chatId/files-token`: `list`, `read` and `write` for the chat's creator and its
   * `reply` members (the root is made the first time), `list` and `read` for `view` members, `403`
   * for anyone else (owners and admins of the workspace included), `404` for a `view` member before
   * the chat has files.
   */
  async token(actor: Actor, chatId: string): Promise<ChatFilesTokenDto> {
    const found = await this.readers.find(chatId, actor.userId);
    if (!found) throw notFound('Chat not found.');
    await this.access.membership(actor, found.chat.workspaceId).catch(() => {
      throw notFound('Chat not found.');
    });
    if (!found.access) throw forbidden("This chat isn't shared with you, so its files aren't either.");
    const write = found.access !== 'view';
    const rootId = found.chat.filesRootId ?? (write ? await this.makeRoot(found.chat, actor) : null);
    if (!rootId) throw notFound('This chat has no files yet.');
    const issued = await this.storageAccess.issueRoots(actor, found.chat.workspaceId, {
      [rootId]: write ? ['list', 'read', 'write'] : ['list', 'read'],
    });
    return { token: issued.token, expiresAt: issued.expiresAt.toISOString(), storageUrl: issued.storageUrl, rootId, write };
  }

  /**
   * `POST /v1/workspaces/:id/from-chats-token` (contracts/product-api.md, "From chats"): the chats
   * the caller reads (theirs, and those shared with them) that have files, newest first, with their
   * folder names, and a token that lists and reads the newest 100 roots, never writes. Taken off a
   * chat, it is gone from the next answer.
   */
  async fromChats(actor: Actor, workspaceId: string): Promise<FromChatsTokenDto> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    const rows: Array<{ id: string; title: string | null; files_root_id: string; created_at: Date; updated_at: Date }> = await this.dataSource.query(
      `SELECT c."id", c."title", c."files_root_id", c."created_at", c."updated_at" FROM "chats" c
       WHERE c."workspace_id" = $1 AND c."files_root_id" IS NOT NULL AND c."deleted_at" IS NULL
         AND (c."created_by" = $2 OR EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" = $2))
       ORDER BY c."updated_at" DESC, c."id"`,
      [workspace.id, actor.userId],
    );
    const names = fromChatsFolderNames(rows.map((row) => ({ chatId: row.id, title: row.title, createdAt: row.created_at })));
    const inToken = rows.slice(0, FROM_CHATS_LIMIT);
    const roots: RootGrants = Object.fromEntries(inToken.map((row) => [row.files_root_id, ['list', 'read']]));
    const issued = await this.storageAccess.issueRoots(actor, workspace.id, roots);
    return {
      token: issued.token,
      expiresAt: issued.expiresAt.toISOString(),
      storageUrl: issued.storageUrl,
      chats: rows.map((row, index) => ({
        chatId: row.id,
        title: row.title,
        folderName: names.get(row.id)!,
        rootId: row.files_root_id,
        updatedAt: new Date(row.updated_at).toISOString(),
        inToken: index < FROM_CHATS_LIMIT,
      })),
    };
  }

  /** The chat's files root, when it has files. */
  async rootOf(chatId: string): Promise<string | null> {
    const rows: Array<{ files_root_id: string | null }> = await this.dataSource.query(`SELECT "files_root_id" FROM "chats" WHERE "id" = $1`, [chatId]);
    return rows[0]?.files_root_id ?? null;
  }

  /**
   * Archives a deleted chat's files root in storage, as a deleted team's folder is
   * (contracts/product-api.md, "Pin, archive and delete"), and notes when. Storage being down leaves
   * it for the deleted-chats sweep: nobody is given a token for it meanwhile, since every route
   * reading the chat answers 404 and no root is made for a deleted chat. False when it failed.
   */
  async archiveRoot(chat: Pick<Chat, 'id' | 'workspaceId' | 'filesRootId'>, options: { missingIsDone?: boolean } = {}): Promise<boolean> {
    if (!chat.filesRootId) return true;
    try {
      await this.internal.archiveRoot(chat.workspaceId, chat.filesRootId);
    } catch (error) {
      // A root storage doesn't have: being made as the chat was deleted (try again), or never made at
      // all, which the sweep settles once the deletion is old enough (`missingIsDone`).
      const missing = error instanceof AppError && error.code === 'not_found';
      if (missing && options.missingIsDone) {
        await this.dataSource.query(`UPDATE "chats" SET "files_archived_at" = now() WHERE "id" = $1 AND "files_archived_at" IS NULL`, [chat.id]);
        return true;
      }
      // The deleted-chats sweep tries again while `files_archived_at` is null.
      this.logger.warn(`Could not archive the files of deleted chat ${chat.id}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
    await this.dataSource.query(`UPDATE "chats" SET "files_archived_at" = now() WHERE "id" = $1 AND "files_archived_at" IS NULL`, [chat.id]);
    return true;
  }

  /** Makes the chat's root once: two callers at once agree on one id, and making it again is a no-op. */
  private async makeRoot(chat: Chat, actor: Actor): Promise<string> {
    // Never for a deleted chat (contracts/product-api.md, "Pin, archive and delete"): no root, and no token to write it.
    const result: unknown[] = await this.dataSource.query(
      `UPDATE "chats" SET "files_root_id" = COALESCE("files_root_id", $2) WHERE "id" = $1 AND "deleted_at" IS NULL RETURNING "files_root_id"`,
      [chat.id, privateRootId()],
    );
    // TypeORM answers an UPDATE with [rows, count] on Postgres.
    const rows = (Array.isArray(result[0]) ? result[0] : result) as Array<{ files_root_id: string }>;
    if (!rows[0]) throw notFound('Chat not found.');
    const rootId = rows[0].files_root_id;
    await this.internal.createRoot(chat.workspaceId, {
      rootId,
      name: chatFilesRootName(chat.id),
      by: { userId: actor.userId, name: displayName(actor), agent: null },
      private: true,
    });
    chat.filesRootId = rootId;
    return rootId;
  }
}
