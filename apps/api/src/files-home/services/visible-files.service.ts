import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import type { Reader } from '../lib/changes.js';

/** Storage lookups at once. */
const LOOKUPS_AT_ONCE = 6;

/** How long the storage service may still be waited for, over several calls. Only the waiting counts. */
export interface StorageWait {
  leftMs: number;
}

/**
 * What a person can open in a workspace now: the share roots their storage token names, and single
 * files and folders as the storage service answers for them. Files Home and History
 * (contracts/product-api.md) both ask here, so the rule is written once. What they do with it
 * differs: History asks about everything it names, Files Home names a change by the share root it
 * was made in.
 */
@Injectable()
export class VisibleFilesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
  ) {}

  /** Each My files root in the workspace, and whose it is. */
  async personRoots(workspaceId: string): Promise<Map<string, string>> {
    const rows: Array<{ root_id: string; user_id: string }> = await this.dataSource.query(
      `SELECT "root_id", "user_id" FROM "person_roots" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    return new Map(rows.map((row) => [row.root_id, row.user_id]));
  }

  /**
   * The share roots the caller can open now, as storage tokens grant them: every team folder for
   * owners and admins, General and their teams' for members, and their own My files from a
   * signed-in session (an API key's token never names it).
   */
  async reader(actor: Actor, workspaceId: string, role: string, personRoots: ReadonlyMap<string, string>): Promise<Reader> {
    const rows: Array<{ root_id: string }> =
      role === 'member'
        ? await this.dataSource.query(
            `SELECT t."root_id" FROM "teams" t WHERE t."workspace_id" = $1
               AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
            [workspaceId, actor.userId],
          )
        : await this.dataSource.query(`SELECT "root_id" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]);
    const roots = new Set(rows.map((row) => row.root_id));
    if (!actor.apiKey) {
      for (const [rootId, userId] of personRoots) if (userId === actor.userId) roots.add(rootId);
    }
    return { userId: actor.userId, roots };
  }

  /**
   * The nodes the person can open now, by id: the storage service's answer, with a token minted as
   * them. Throws when it doesn't answer, so that not asked is never taken for not there. What it
   * takes to answer goes off `wait`, and with nothing left there it is asked no more.
   */
  async visibleNodes(actor: Actor, workspaceId: string, nodeIds: readonly string[], wait?: StorageWait): Promise<Map<string, StorageNode>> {
    const found = new Map<string, StorageNode>();
    if (!nodeIds.length) return found;
    const { token } = await this.storageAccess.issue(actor, workspaceId, undefined, actor.apiKey ? {} : { myFiles: 'read' });
    const session = this.storage.withToken(token);
    for (let i = 0; i < nodeIds.length; i += LOOKUPS_AT_ONCE) {
      if (wait && wait.leftMs <= 0) throw new StorageError(503, 'storage_unavailable', 'The storage service took too long.');
      const asked = Date.now();
      await Promise.all(
        nodeIds.slice(i, i + LOOKUPS_AT_ONCE).map(async (nodeId) => {
          const node = await session.node(nodeId, { timeoutMs: wait?.leftMs }).catch((error: unknown) => {
            // 403 and 404: the caller can't see it, or it is gone.
            if (error instanceof StorageError && (error.status === 403 || error.status === 404)) return null;
            throw error;
          });
          if (node) found.set(nodeId, node);
        }),
      );
      if (wait) wait.leftMs -= Date.now() - asked;
    }
    return found;
  }
}
