import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { ACCOUNT_USE_ROWS } from '../lib/plugin-uses.js';
import { type OwnAccountUsed, SAVE_SHARED_TOOL } from '../lib/shared-writes.js';

/**
 * Whether a run has used a person's own account (decided 2026-12-08: sharing someone's private
 * context with others asks first, lib/shared-writes.ts). Read at each write, from what the run
 * recorded as it went: its plugin calls (written as each call is made) and the accounts its hidden
 * parts count (a call's step, a card, a helper's result: run_roots). A turn it carries on from
 * counts too, as its text can still be in the agent's context: its session's earlier runs, its
 * chat's earlier runs and its swarm's (as skills/lib/outside-reads.ts reads them).
 */
@Injectable()
export class OwnAccountUsesService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** The person-owned accounts the run drew from, each once; empty when none. An account gone since counts, unnamed. */
  async ofRun(runId: string): Promise<OwnAccountUsed[]> {
    if (!isUuid(runId)) return [];
    const rows: Array<{ provider: string | null; handle: string | null; owner: string | null }> = await this.db.query(
      `WITH carried AS (
         SELECT o."id" FROM "runs" r
           JOIN "runs" o ON o."workspace_id" = r."workspace_id" AND (
                o."id" = r."id"
             OR (r."session_id" IS NOT NULL AND o."session_id" = r."session_id" AND o."created_at" <= r."created_at")
             OR (r."chat_id" IS NOT NULL AND o."chat_id" = r."chat_id" AND o."created_at" <= r."created_at")
             OR (r."root_run_id" IS NOT NULL AND (o."id" = r."root_run_id" OR o."root_run_id" = r."root_run_id")))
          WHERE r."id" = $1
       ),
       used AS (
         SELECT c."account_id" AS "account" FROM "plugin_calls" c
          WHERE c."run_id" IN (SELECT "id" FROM carried) AND c."account_id" IS NOT NULL AND c."outcome" IN ('running', 'ran', 'allowed')
         UNION
         SELECT p."account" FROM "run_roots" rr CROSS JOIN LATERAL unnest(rr."plugins") AS p("account")
          WHERE rr."run_id" IN (SELECT "id" FROM carried) AND ${ACCOUNT_USE_ROWS}
       )
       SELECT a."provider", a."handle", COALESCE(NULLIF(trim(u."name"), ''), u."email") AS "owner"
         FROM used
         LEFT JOIN "plugin_accounts" a ON a."id" = used."account"
         LEFT JOIN "users" u ON u."id" = a."owner_user_id"
        WHERE a."id" IS NULL OR a."owner_kind" = 'person'
        ORDER BY a."provider" NULLS LAST, a."handle"`,
      [runId],
    );
    return rows.map((row) => ({ provider: row.provider, handle: row.handle, owner: row.owner }));
  }

  /** Whether a person allowed the run's changes where others read them, on its save-back card. */
  async sharedWritesAllowed(runId: string): Promise<boolean> {
    if (!isUuid(runId)) return false;
    const rows: unknown[] = await this.db.query(`SELECT 1 FROM "approvals" WHERE "run_id" = $1 AND "tool" = $2 AND "status" = 'allowed' LIMIT 1`, [runId, SAVE_SHARED_TOOL]);
    return rows.length > 0;
  }

  /** Whether anyone but `personId` reads a chat: its creator or a member. */
  async chatShared(chatId: string, personId: string): Promise<boolean> {
    if (!isUuid(chatId) || !isUuid(personId)) return true;
    const rows: unknown[] = await this.db.query(
      `SELECT 1 FROM "chats" c WHERE c."id" = $1 AND (c."created_by" <> $2 OR EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" <> $2)) LIMIT 1`,
      [chatId, personId],
    );
    return rows.length > 0;
  }
}
