import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import { forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { AccessTokensService } from '../../tokens/services/access-tokens.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import {
  itemGrants,
  MAX_PEOPLE_PER_ITEM,
  MAX_SHARES_PER_OWNER,
  type ShareLevel,
  sharedPath,
  shareNames,
} from '../lib/person-shares.js';

/** A share row with both people's names. */
interface ShareRow {
  id: string;
  workspace_id: string;
  node_id: string;
  root_id: string;
  owner_user_id: string;
  user_id: string;
  level: ShareLevel;
  name: string;
  kind: 'file' | 'folder';
  created_at: Date;
  updated_at: Date;
  owner_name: string | null;
  owner_email: string | null;
  owner_image: string | null;
  user_name: string | null;
  user_email: string | null;
  user_image: string | null;
}

const SHARE_SELECT = `
  SELECT s.*, o."name" AS "owner_name", o."email" AS "owner_email", o."image" AS "owner_image",
         u."name" AS "user_name", u."email" AS "user_email", u."image" AS "user_image"
    FROM "person_shares" s
    LEFT JOIN "users" o ON o."id" = s."owner_user_id"
    LEFT JOIN "users" u ON u."id" = s."user_id"`;

const nameOf = (name: string | null, email: string | null) => name?.trim() || email || 'Someone';

export interface SharePerson {
  shareId: string;
  userId: string;
  name: string;
  image: string | null;
  level: ShareLevel;
  sharedAt: string;
}

export interface SharedByMe {
  nodeId: string;
  people: SharePerson[];
}

export interface SharedWithMe {
  shareId: string;
  nodeId: string;
  rootId: string;
  kind: 'file' | 'folder';
  name: string;
  mediaType: string | null;
  as: string;
  path: string;
  level: ShareLevel;
  sharedBy: { userId: string; name: string; image: string | null };
  sharedAt: string;
}

export interface Share {
  id: string;
  nodeId: string;
  userId: string;
  name: string;
  level: ShareLevel;
  sharedAt: string;
}

/** What a share's item is now, as its owner's My files has it. */
type Look = { state: 'here'; node: StorageNode } | { state: 'gone' } | { state: 'unknown' };

/**
 * Sharing a private item with people (contracts/person-shares.md): shares of items in their owners'
 * My files, checked against the storage service as it is now, and the `items` of the tokens that
 * reach them. Only signed-in people share and list.
 */
@Injectable()
export class PersonSharesService {
  private readonly storageUrl: string;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly myFiles: MyFilesService,
    private readonly tokens: AccessTokensService,
    private readonly storage: StoragePublicClient,
    @InjectEnv() env: Env,
  ) {
    this.storageUrl = env.STORAGE_PUBLIC_URL;
  }

  /** The workspace's id, for a signed-in member; `403` for a key, a run or a connected agent. */
  private async signedIn(actor: Actor, workspaceId: string): Promise<string> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    if (actor.apiKey || actor.run || actor.connection) throw forbidden('Only a signed-in person shares private items.');
    return workspace.id;
  }

  private async rows(where: string, params: unknown[]): Promise<ShareRow[]> {
    return this.db.query(`${SHARE_SELECT} WHERE ${where} ORDER BY s."created_at" DESC, s."id"`, params);
  }

  // --- looking items up ---------------------------------------------------------------------------

  /** A token for reading one owner's My files, to look items up there as they are now. */
  private async ownerSession(workspaceId: string, ownerId: string, rootId: string) {
    const { token } = await this.tokens.mint({ userId: ownerId, name: 'Otterflo', workspaceId, roots: { [rootId]: ['list'] } });
    return this.storage.withToken(token);
  }

  /** Each share's item, looked up in its owner's My files: here (still there and live), gone, or unknown (storage out of reach). */
  private async look(shares: readonly Pick<ShareRow, 'id' | 'workspace_id' | 'owner_user_id' | 'root_id' | 'node_id'>[]): Promise<Map<string, Look>> {
    const looks = new Map<string, Look>();
    const byOwner = new Map<string, typeof shares>();
    for (const share of shares) {
      const key = `${share.workspace_id}:${share.owner_user_id}:${share.root_id}`;
      byOwner.set(key, [...(byOwner.get(key) ?? []), share]);
    }
    for (const group of byOwner.values()) {
      const first = group[0]!;
      let session;
      try {
        session = await this.ownerSession(first.workspace_id, first.owner_user_id, first.root_id);
      } catch {
        for (const share of group) looks.set(share.id, { state: 'unknown' });
        continue;
      }
      const nodes = new Map<string, Look>();
      const queue = [...new Set(group.map((share) => share.node_id))];
      const workers = Array.from({ length: Math.min(8, queue.length) }, async () => {
        for (let nodeId = queue.shift(); nodeId; nodeId = queue.shift()) {
          try {
            const node = await session.node(nodeId);
            nodes.set(nodeId, node && node.rootId === first.root_id && node.id !== first.root_id ? { state: 'here', node } : { state: 'gone' });
          } catch (error) {
            // Only "not there" (404, or 403 for a node the owner's token no longer reaches) means gone. A 401 or a
            // 400 says nothing about the item (a signing key the storage service hasn't fetched yet): deleting
            // every share looked up then would end them all for nothing (security review 2026-12-08).
            nodes.set(nodeId, error instanceof StorageError && !error.unavailable && (error.status === 404 || error.status === 403) ? { state: 'gone' } : { state: 'unknown' });
          }
        }
      });
      await Promise.all(workers);
      for (const share of group) looks.set(share.id, nodes.get(share.node_id) ?? { state: 'unknown' });
    }
    return looks;
  }

  /** Drops the shares whose item is gone, and keeps the name and kind of those still here. */
  private async settle(rows: ShareRow[], looks: Map<string, Look>): Promise<ShareRow[]> {
    const gone = rows.filter((row) => looks.get(row.id)?.state === 'gone').map((row) => row.id);
    if (gone.length) await this.db.query(`DELETE FROM "person_shares" WHERE "id" = ANY($1::uuid[])`, [gone]);
    for (const row of rows) {
      const look = looks.get(row.id);
      if (look?.state !== 'here') continue;
      if (look.node.name !== row.name || look.node.kind !== row.kind) {
        row.name = look.node.name;
        row.kind = look.node.kind;
        await this.db.query(`UPDATE "person_shares" SET "name" = $2, "kind" = $3 WHERE "id" = $1`, [row.id, row.name, row.kind]);
      }
    }
    return rows.filter((row) => !gone.includes(row.id));
  }

  // --- the owner ----------------------------------------------------------------------------------

  /** The caller's own shares, by item; with `nodeId`, that item's only. */
  async mine(actor: Actor, workspaceId: string, nodeId?: string): Promise<{ items: SharedByMe[] }> {
    const ws = await this.signedIn(actor, workspaceId);
    if (nodeId !== undefined && !isUuid(nodeId)) return { items: [] };
    const rows = await this.rows(`s."workspace_id" = $1 AND s."owner_user_id" = $2${nodeId ? ` AND s."node_id" = $3` : ''}`, nodeId ? [ws, actor.userId, nodeId] : [ws, actor.userId]);
    const kept = await this.settle(rows, await this.look(rows));
    const items = new Map<string, SharePerson[]>();
    for (const row of [...kept].sort((a, b) => nameOf(a.user_name, a.user_email).localeCompare(nameOf(b.user_name, b.user_email)))) {
      items.set(row.node_id, [
        ...(items.get(row.node_id) ?? []),
        { shareId: row.id, userId: row.user_id, name: nameOf(row.user_name, row.user_email), image: row.user_image, level: row.level, sharedAt: row.created_at.toISOString() },
      ]);
    }
    return { items: [...items].map(([id, people]) => ({ nodeId: id, people })) };
  }

  /** Shares an item of the caller's My files with a member, or changes their level. */
  async put(actor: Actor, workspaceId: string, input: { nodeId: string; userId: string; level: ShareLevel }): Promise<Share> {
    const ws = await this.signedIn(actor, workspaceId);
    if (!isUuid(input.nodeId)) throw notFound('Item not found.');
    if (input.userId === actor.userId) throw invalid('You already have it.');
    const people: Array<{ name: string | null; email: string }> = isUuid(input.userId)
      ? await this.db.query(
          `SELECT u."name", u."email" FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id" WHERE m."workspace_id" = $1 AND m."user_id" = $2`,
          [ws, input.userId],
        )
      : [];
    if (!people.length) throw invalid("That person isn't a member of this workspace.");
    const rootId = await this.myFiles.rootOf(ws, actor.userId);
    if (!rootId) throw notFound('Item not found.');
    const look = (await this.look([{ id: 'item', workspace_id: ws, owner_user_id: actor.userId, root_id: rootId, node_id: input.nodeId }])).get('item');
    if (look?.state === 'unknown') throw storageUnavailable();
    if (look?.state !== 'here') throw notFound('Item not found.');
    const node = look.node;
    const [{ people: onItem, owned }] = (await this.db.query(
      `SELECT count(*) FILTER (WHERE "node_id" = $3 AND "user_id" <> $4)::int AS "people", count(*)::int AS "owned"
         FROM "person_shares" WHERE "workspace_id" = $1 AND "owner_user_id" = $2`,
      [ws, actor.userId, input.nodeId, input.userId],
    )) as Array<{ people: number; owned: number }>;
    const exists: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "person_shares" WHERE "node_id" = $1 AND "user_id" = $2`, [input.nodeId, input.userId]);
    if (!exists.length && onItem! >= MAX_PEOPLE_PER_ITEM) throw invalid(`An item can be shared with ${MAX_PEOPLE_PER_ITEM} people at most.`);
    if (!exists.length && owned! >= MAX_SHARES_PER_OWNER) throw invalid(`You can share ${MAX_SHARES_PER_OWNER} items with people at most. Stop sharing one to share another.`);
    const saved: ShareRow[] = await this.db.query(
      `INSERT INTO "person_shares" ("workspace_id", "node_id", "root_id", "owner_user_id", "user_id", "level", "name", "kind")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT ("node_id", "user_id") DO UPDATE SET "level" = EXCLUDED."level", "name" = EXCLUDED."name", "kind" = EXCLUDED."kind",
         "root_id" = EXCLUDED."root_id", "owner_user_id" = EXCLUDED."owner_user_id", "updated_at" = now()
       RETURNING *`,
      [ws, input.nodeId, rootId, actor.userId, input.userId, input.level, node.name, node.kind],
    );
    const row = saved[0]!;
    return { id: row.id, nodeId: row.node_id, userId: row.user_id, name: nameOf(people[0]!.name, people[0]!.email), level: row.level, sharedAt: row.created_at.toISOString() };
  }

  /** Revoke (the owner) or leave (its person). */
  async remove(actor: Actor, workspaceId: string, shareId: string): Promise<void> {
    const ws = await this.signedIn(actor, workspaceId);
    if (!isUuid(shareId)) throw notFound('Share not found.');
    const removed: unknown[] = await this.db.query(
      `DELETE FROM "person_shares" WHERE "id" = $1 AND "workspace_id" = $2 AND ($3 IN ("owner_user_id", "user_id")) RETURNING "id"`,
      [shareId, ws, actor.userId],
    );
    if (!(Array.isArray(removed[0]) ? removed[0] : removed).length) throw notFound('Share not found.');
  }

  /** Stops sharing an item of the caller's with everyone. */
  async stopSharing(actor: Actor, workspaceId: string, nodeId: string): Promise<{ removed: number }> {
    const ws = await this.signedIn(actor, workspaceId);
    if (!isUuid(nodeId)) return { removed: 0 };
    const result: unknown[] = await this.db.query(
      `DELETE FROM "person_shares" WHERE "workspace_id" = $1 AND "owner_user_id" = $2 AND "node_id" = $3 RETURNING "id"`,
      [ws, actor.userId, nodeId],
    );
    return { removed: (Array.isArray(result[0]) ? result[0] : result).length };
  }

  // --- the people it is shared with ---------------------------------------------------------------

  /** What others shared with the caller: checked now, the outermost of nested items only, newest first. */
  async sharedWithMe(actor: Actor, workspaceId: string): Promise<{ items: SharedWithMe[] }> {
    const ws = await this.signedIn(actor, workspaceId);
    const rows = await this.rows(`s."workspace_id" = $1 AND s."user_id" = $2`, [ws, actor.userId]);
    // Named among all of them, as the token names them (`itemGrants`), before any drop out.
    const names = shareNames(rows.map(named));
    const looks = await this.look(rows);
    const kept = await this.settle(rows, looks);
    const paths = new Map<string, string>();
    for (const row of kept) {
      const look = looks.get(row.id);
      if (look?.state === 'here') paths.set(row.id, `${look.node.rootId}:${look.node.path.toLowerCase()}`);
    }
    const inside = (row: ShareRow) => {
      const mine = paths.get(row.id);
      return !!mine && kept.some((other) => other.id !== row.id && !!paths.get(other.id) && mine.startsWith(`${paths.get(other.id)}/`));
    };
    return {
      items: kept
        .filter((row) => !inside(row))
        .map((row) => {
          const look = looks.get(row.id);
          const as = names.get(row.id)!;
          return {
            shareId: row.id,
            nodeId: row.node_id,
            rootId: row.root_id,
            kind: row.kind,
            name: row.name,
            mediaType: look?.state === 'here' ? (look.node.mediaType ?? null) : null,
            as,
            path: sharedPath(as),
            level: row.level,
            sharedBy: { userId: row.owner_user_id, name: nameOf(row.owner_name, row.owner_email), image: row.owner_image },
            sharedAt: row.created_at.toISOString(),
          };
        }),
    };
  }

  /** A token naming one item shared with the caller and nothing else, for the 101st share and older. */
  async itemToken(actor: Actor, workspaceId: string, shareId: string): Promise<{ token: string; expiresAt: Date; storageUrl: string }> {
    const ws = await this.signedIn(actor, workspaceId);
    if (!isUuid(shareId)) throw notFound('Share not found.');
    const all = await this.rows(`s."workspace_id" = $1 AND s."user_id" = $2`, [ws, actor.userId]);
    const share = all.find((row) => row.id === shareId);
    if (!share) throw notFound('Share not found.');
    const grant = itemGrants(all.map(grantable), { limit: all.length }).find((item) => item.node === share.node_id)!;
    const { token, expiresAt } = await this.tokens.mint({ userId: actor.userId, name: nameOf(actor.name, actor.email), workspaceId: ws, roots: {}, items: [grant] });
    return { token, expiresAt, storageUrl: this.storageUrl };
  }
}

const named = (row: ShareRow) => ({ id: row.id, name: row.name, kind: row.kind, sharerName: nameOf(row.owner_name, row.owner_email), createdAt: row.created_at });
const grantable = (row: ShareRow) => ({ ...named(row), nodeId: row.node_id, rootId: row.root_id, level: row.level });
