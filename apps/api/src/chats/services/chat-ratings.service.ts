import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ratingsById, type MessageRating } from '../lib/message-ratings.js';

/**
 * People's Good answer and Bad answer on agents' answers (contracts/product-api.md, "Rating an
 * answer"): one row per person per message, theirs only. ChatsService checks who may rate what;
 * this keeps the rows.
 */
@Injectable()
export class ChatRatingsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The reader's own ratings of these messages, by message id. */
  async mine(userId: string, messageIds: readonly string[]): Promise<Map<string, MessageRating>> {
    if (!messageIds.length) return new Map();
    const rows: Array<{ message_id: string; value: unknown }> = await this.dataSource.query(
      `SELECT "message_id", "value" FROM "chat_message_ratings" WHERE "user_id" = $1 AND "message_id" = ANY($2::uuid[])`,
      [userId, [...messageIds]],
    );
    return ratingsById(rows);
  }

  /** Sets the person's rating of a message, replacing the one they gave before. */
  async set(chat: { id: string; workspaceId: string }, userId: string, messageId: string, value: MessageRating): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO "chat_message_ratings" ("message_id", "user_id", "chat_id", "workspace_id", "value", "rated_at")
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT ("message_id", "user_id") DO UPDATE SET "value" = EXCLUDED."value", "rated_at" = now()`,
      [messageId, userId, chat.id, chat.workspaceId, value],
    );
  }

  /** Takes the person's rating of a message back. None: nothing changes. */
  async clear(userId: string, messageId: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM "chat_message_ratings" WHERE "message_id" = $1 AND "user_id" = $2`, [messageId, userId]);
  }
}
