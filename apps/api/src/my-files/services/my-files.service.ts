import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { privateRootId } from '../../chats/lib/chat-files.js';
import { isUuid } from '../../common/lib/ids.js';
import { StorageInternalClient } from '../../storage/services/storage-internal.client.js';
import { KEEP_MY_FILES_OF_PEOPLE_WHO_LEAVE, MY_FILES, personRootName } from '../lib/my-files.js';

/** A person's My files, with their name for other readers ("Alex Morgan's files"). */
export interface PersonFiles {
  userId: string;
  rootId: string;
  name: string;
}

/**
 * Each person's own files in a workspace (contracts/product-api.md, "Private and From chats"): a
 * private share root of theirs (contracts/access-token.md, "Private roots"), named "Private"
 * (personRootName), made the first time their signed-in session asks for a storage token. Only
 * their own tokens name it: their session's, and a chat run's they chose to give it. Roots made
 * before 2026-12-08 were named "My files": each is renamed "Private" once, the next time its
 * person's session gets a storage token (`named_private_at`).
 */
@Injectable()
export class MyFilesService {
  private readonly logger = new Logger(MyFilesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly internal: StorageInternalClient,
  ) {}

  /** The person's own root (Private), or null before they first had one. */
  async rootOf(workspaceId: string, userId: string): Promise<string | null> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return null;
    const rows: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT "root_id" FROM "person_roots" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [workspaceId, userId],
    );
    return rows[0]?.root_id ?? null;
  }

  /**
   * The person's My files, made the first time. Two requests at once agree on one id; making the
   * storage root again is a no-op for the same id.
   */
  async ensure(workspaceId: string, person: { userId: string; name: string }): Promise<string> {
    const name = await this.rootName(workspaceId);
    const named = name === MY_FILES;
    const result: unknown[] = await this.dataSource.query(
      `INSERT INTO "person_roots" ("workspace_id", "user_id", "root_id", "named_private_at") VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END)
       ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET "root_id" = "person_roots"."root_id"
       RETURNING "root_id", "named_private_at"`,
      [workspaceId, person.userId, privateRootId(), named],
    );
    const rows = (Array.isArray(result[0]) ? result[0] : result) as Array<{ root_id: string; named_private_at: Date | null }>;
    const rootId = rows[0]!.root_id;
    await this.internal.createRoot(workspaceId, {
      rootId,
      name,
      by: { userId: person.userId, name: person.name, agent: null },
      private: true,
    });
    if (named && !rows[0]!.named_private_at) await this.namePrivate(workspaceId, person.userId, rootId);
    return rootId;
  }

  /**
   * The name of the workspace's person roots: "Private", or "My files" while a team folder has the
   * name "Private" from before it was kept for everyone's own (no team can take it since).
   */
  async rootName(workspaceId: string): Promise<string> {
    const rows: Array<{ taken: boolean }> = await this.dataSource.query(
      `SELECT EXISTS (SELECT 1 FROM "teams" WHERE "workspace_id" = $1 AND lower("name") = lower($2)) AS "taken"`,
      [workspaceId, MY_FILES],
    );
    return personRootName(!!rows[0]?.taken);
  }

  /**
   * The one-time rename of a person root made before 2026-12-08, "My files", to "Private"
   * (contracts/product-api.md, "Private"). Only its name changes: its id, its files and every
   * token naming it stay; paths written with the old name still find it. A failure leaves it for
   * the person's next token.
   */
  private async namePrivate(workspaceId: string, userId: string, rootId: string): Promise<void> {
    try {
      await this.internal.renameRoot(workspaceId, rootId, MY_FILES);
      await this.dataSource.query(`UPDATE "person_roots" SET "named_private_at" = now() WHERE "workspace_id" = $1 AND "user_id" = $2`, [
        workspaceId,
        userId,
      ]);
    } catch (error) {
      this.logger.warn(`Could not rename the own files of ${userId} in ${workspaceId} to "${MY_FILES}": ${String(error)}`);
    }
  }

  /** Every My files in the workspace, with whose it is: for naming them to other readers of a shared chat. */
  async ofWorkspace(workspaceId: string): Promise<PersonFiles[]> {
    if (!isUuid(workspaceId)) return [];
    const rows: Array<{ user_id: string; root_id: string; name: string | null; email: string | null }> = await this.dataSource.query(
      `SELECT pr."user_id", pr."root_id", u."name", u."email" FROM "person_roots" pr LEFT JOIN "users" u ON u."id" = pr."user_id"
       WHERE pr."workspace_id" = $1`,
      [workspaceId],
    );
    return rows.map((row) => ({ userId: row.user_id, rootId: row.root_id, name: row.name?.trim() || row.email || 'Someone' }));
  }

  /**
   * Someone left the workspace, or was removed: their My files is archived, and nobody can open it,
   * owners included (`KEEP_MY_FILES_OF_PEOPLE_WHO_LEAVE`). Joining again starts an empty one.
   */
  async personLeft(workspaceId: string, userId: string): Promise<void> {
    if (KEEP_MY_FILES_OF_PEOPLE_WHO_LEAVE) return;
    const rows: Array<{ root_id: string }> = await this.dataSource.query(
      `DELETE FROM "person_roots" WHERE "workspace_id" = $1 AND "user_id" = $2 RETURNING "root_id"`,
      [workspaceId, userId],
    );
    const deleted = (Array.isArray(rows[0]) ? rows[0] : rows) as Array<{ root_id: string }>;
    for (const row of deleted) {
      try {
        await this.internal.archiveRoot(workspaceId, row.root_id);
      } catch (error) {
        // Nobody's token names it any more, so it can't be opened; its bytes count until archived by hand.
        this.logger.error(`Could not archive the My files ${row.root_id} of ${userId} in ${workspaceId}: ${String(error)}`);
      }
    }
  }
}
