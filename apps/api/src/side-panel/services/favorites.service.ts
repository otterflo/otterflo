import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { RoutineFoldersService } from '../../routines/services/routine-folders.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import type { FavoriteDto, FavoritesDto } from '../dto/favorites.dto.js';
import type { FavoriteSnapshot } from '../entities/favorite.entity.js';
import {
  FAVORITES_FULL_MESSAGE,
  FAVORITES_MAX,
  type FavoriteKind,
  type FavoriteRef,
  parseFavoriteRef,
  rankAtEnd,
  rankForMove,
  sameRef,
} from '../lib/favorites.js';
import { UiSettingsService } from './ui-settings.service.js';

/** Storage lookups at once. */
const LOOKUPS_AT_ONCE = 8;
const NEW_CHAT = 'New chat';

interface FavoriteRow {
  id: string;
  kind: FavoriteKind;
  item_id: string;
  rank: string;
  snapshot: FavoriteSnapshot | null;
  created_at: Date;
}

interface TeamRow {
  id: string;
  name: string;
  color: string;
  icon: string;
  root_id: string;
}

/** What the caller can open now, read once per request. */
interface Reach {
  teamsByRoot: Map<string, TeamRow>;
  teamsById: Map<string, TeamRow>;
  myFilesRoot: string | null;
}

/** A favorite as the caller can open it now: its snapshot, or `null` when it is gone for them. */
type Resolved = Map<string, FavoriteSnapshot | null>;

/** The storage service didn't answer: node favorites stay as last seen. */
class StorageUnreachable extends Error {}

const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) && Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));
const keyOf = (ref: { kind: string; item_id?: string; id?: string }) => `${ref.kind}:${(ref.item_id ?? ref.id ?? '').toLowerCase()}`;

const toDto = (row: FavoriteRow, snapshot: FavoriteSnapshot): FavoriteDto => ({
  kind: row.kind,
  id: row.item_id,
  name: snapshot.name,
  node: row.kind === 'node' ? snapshot.node : null,
  teamspace: snapshot.teamspace,
  private: snapshot.private,
  starredAt: new Date(row.created_at).toISOString(),
});

/**
 * Favorites (contracts/side-panel.md, "Favorites"): what a person starred in a workspace, in their
 * order. Every look checks each item as the caller, now: a node with the caller's storage token, a
 * chat by its members, a routine by its team folder. One they can no longer open is deleted.
 */
@Injectable()
export class FavoritesService {
  private readonly logger = new Logger(FavoritesService.name);

  constructor(
    private readonly settings: UiSettingsService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly myFiles: MyFilesService,
    private readonly folders: RoutineFoldersService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async list(actor: Actor, workspaceId: string): Promise<FavoritesDto> {
    const id = await this.settings.scope(actor, workspaceId);
    return { items: await this.visible(actor, id) };
  }

  /** Stars an item, at the end. `created` is false when it was already starred (it stays where it is). */
  async star(actor: Actor, workspaceId: string, body: unknown): Promise<{ favorite: FavoriteDto; created: boolean }> {
    const id = await this.settings.scope(actor, workspaceId);
    const input = (body ?? {}) as { kind?: unknown; id?: unknown };
    const ref = parseFavoriteRef(input.kind, input.id);

    const existing = await this.row(id, actor.userId, ref);
    if (existing) {
      const snapshot = await this.checkOne(actor, id, existing);
      if (snapshot) return { favorite: toDto(existing, snapshot), created: false };
    }

    const resolved = await this.resolveOrRefuse(actor, id, ref);
    const last: Array<{ rank: string }> = await this.dataSource.query(
      `SELECT "rank" FROM "favorites" WHERE "workspace_id" = $1 AND "user_id" = $2 ORDER BY "rank" COLLATE "C" DESC LIMIT 1`,
      [id, actor.userId],
    );
    const inserted = rowsOf<FavoriteRow>(
      await this.dataSource.query(
        `INSERT INTO "favorites" ("workspace_id", "user_id", "kind", "item_id", "rank", "snapshot")
         SELECT $1, $2, $3, $4, $5, $6::jsonb
          WHERE (SELECT count(*) FROM "favorites" WHERE "workspace_id" = $1 AND "user_id" = $2) < $7
         ON CONFLICT ("workspace_id", "user_id", "kind", "item_id") DO UPDATE SET "snapshot" = EXCLUDED."snapshot"
         RETURNING "id", "kind", "item_id", "rank", "snapshot", "created_at", (xmax = 0) AS "created"`,
        [id, actor.userId, ref.kind, ref.id, rankAtEnd(last[0]?.rank ?? null), JSON.stringify(resolved), FAVORITES_MAX],
      ),
    ) as Array<FavoriteRow & { created: boolean }>;
    const row = inserted[0];
    if (!row) throw invalid(FAVORITES_FULL_MESSAGE);
    return { favorite: toDto(row, resolved), created: row.created === true };
  }

  async unstar(actor: Actor, workspaceId: string, kind: string, itemId: string): Promise<void> {
    const id = await this.settings.scope(actor, workspaceId);
    const ref = parseFavoriteRef(kind, itemId);
    await this.dataSource.query(`DELETE FROM "favorites" WHERE "workspace_id" = $1 AND "user_id" = $2 AND "kind" = $3 AND "item_id" = $4`, [
      id,
      actor.userId,
      ref.kind,
      ref.id,
    ]);
  }

  /** Moves a favorite just before another one, or to the end. One row changes. */
  async move(actor: Actor, workspaceId: string, kind: string, itemId: string, body: unknown): Promise<FavoritesDto> {
    const id = await this.settings.scope(actor, workspaceId);
    const moving = parseFavoriteRef(kind, itemId);
    const input = (body ?? {}) as { before?: unknown };
    if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) throw invalid('The body must be an object.');
    const extra = Object.keys(body ?? {}).filter((key) => key !== 'before');
    if (extra.length) throw invalid(`The body has no ${extra.map((key) => `"${key}"`).join(', ')}.`);
    let before: FavoriteRef | null = null;
    if (input.before !== undefined && input.before !== null) {
      if (typeof input.before !== 'object' || Array.isArray(input.before)) throw invalid('before must be { kind, id } or null.');
      const given = input.before as { kind?: unknown; id?: unknown };
      before = parseFavoriteRef(given.kind, given.id, 'before');
    }

    const rows = await this.rows(id, actor.userId);
    const refs = rows.map((row) => ({ kind: row.kind, id: row.item_id, rank: row.rank }));
    const missing = notFound('That item isn’t one of your favorites.');
    if (!refs.some((ref) => sameRef(ref, moving))) throw missing;
    if (before && !refs.some((ref) => sameRef(ref, before))) throw missing;
    const rank = rankForMove(refs, moving, before);
    if (rank !== null) {
      await this.dataSource.query(`UPDATE "favorites" SET "rank" = $5 WHERE "workspace_id" = $1 AND "user_id" = $2 AND "kind" = $3 AND "item_id" = $4`, [
        id,
        actor.userId,
        moving.kind,
        moving.id,
        rank,
      ]);
    }
    return { items: await this.visible(actor, id) };
  }

  // --- reading ---------------------------------------------------------------------------------

  private async rows(workspaceId: string, userId: string): Promise<FavoriteRow[]> {
    return this.dataSource.query(
      `SELECT "id", "kind", "item_id", "rank", "snapshot", "created_at" FROM "favorites"
        WHERE "workspace_id" = $1 AND "user_id" = $2
        ORDER BY "rank" COLLATE "C", "created_at", "id"`,
      [workspaceId, userId],
    );
  }

  private async row(workspaceId: string, userId: string, ref: FavoriteRef): Promise<FavoriteRow | undefined> {
    const rows: FavoriteRow[] = await this.dataSource.query(
      `SELECT "id", "kind", "item_id", "rank", "snapshot", "created_at" FROM "favorites"
        WHERE "workspace_id" = $1 AND "user_id" = $2 AND "kind" = $3 AND "item_id" = $4`,
      [workspaceId, userId, ref.kind, ref.id],
    );
    return rows[0];
  }

  /** The favorites the caller can open now, in order. Those they can't are deleted; the rest keep what they look like now. */
  private async visible(actor: Actor, workspaceId: string): Promise<FavoriteDto[]> {
    const rows = await this.rows(workspaceId, actor.userId);
    if (!rows.length) return [];
    const resolved = await this.resolve(actor, workspaceId, rows);
    const gone: string[] = [];
    const changed: Array<{ id: string; snapshot: FavoriteSnapshot }> = [];
    const items: FavoriteDto[] = [];
    for (const row of rows) {
      const found = resolved.get(keyOf(row));
      if (found === null) {
        gone.push(row.id);
        continue;
      }
      // Unchecked (the storage service didn't answer): as last seen.
      const snapshot = found ?? row.snapshot;
      if (!snapshot) continue;
      if (found && JSON.stringify(found) !== JSON.stringify(row.snapshot)) changed.push({ id: row.id, snapshot: found });
      items.push(toDto(row, snapshot));
    }
    if (gone.length) await this.dataSource.query(`DELETE FROM "favorites" WHERE "id" = ANY($1::uuid[])`, [gone]);
    if (changed.length) {
      await this.dataSource.query(
        `UPDATE "favorites" f SET "snapshot" = c."snapshot"
           FROM jsonb_to_recordset($1::jsonb) AS c("id" uuid, "snapshot" jsonb)
          WHERE f."id" = c."id"`,
        [JSON.stringify(changed)],
      );
    }
    return items;
  }

  /** One favorite checked as the caller now; null when they can't open it (the row goes). */
  private async checkOne(actor: Actor, workspaceId: string, row: FavoriteRow): Promise<FavoriteSnapshot | null> {
    const resolved = await this.resolve(actor, workspaceId, [row]);
    const found = resolved.get(keyOf(row));
    if (found === null) {
      await this.dataSource.query(`DELETE FROM "favorites" WHERE "id" = $1`, [row.id]);
      return null;
    }
    return found ?? row.snapshot;
  }

  /** An item about to be starred: what it looks like, `404` when the caller can't open it, `503` when storage can't say. */
  private async resolveOrRefuse(actor: Actor, workspaceId: string, ref: FavoriteRef): Promise<FavoriteSnapshot> {
    const resolved = await this.resolve(actor, workspaceId, [{ kind: ref.kind, item_id: ref.id }], { strict: true });
    const found = resolved.get(keyOf({ kind: ref.kind, id: ref.id }));
    if (!found) throw notFound('Nothing you can open has that id.');
    return found;
  }

  /**
   * Each item as the caller can open it now, by `kind:id`: its snapshot, or null when it is gone for
   * them. Nodes the storage service couldn't check are left out of the map (strict: `503`).
   */
  private async resolve(
    actor: Actor,
    workspaceId: string,
    items: ReadonlyArray<Pick<FavoriteRow, 'kind' | 'item_id'>>,
    options: { strict?: boolean } = {},
  ): Promise<Resolved> {
    const out: Resolved = new Map();
    const reach = await this.reach(workspaceId, actor.userId);
    const of = (kind: FavoriteKind) => items.filter((item) => item.kind === kind).map((item) => item.item_id);

    const nodeIds = of('node');
    if (nodeIds.length) {
      try {
        for (const [nodeId, node] of await this.nodes(actor, workspaceId, nodeIds)) {
          out.set(`node:${nodeId.toLowerCase()}`, node ? this.nodeSnapshot(node, reach) : null);
        }
      } catch (error) {
        if (!(error instanceof StorageUnreachable)) throw error;
        if (options.strict) throw storageUnavailable();
        this.logger.warn(`Favorites: nodes shown as last seen, the storage service didn't answer (${error.message})`);
      }
    }

    const chatIds = of('chat');
    if (chatIds.length) {
      const chats: Array<{ id: string; title: string | null }> = await this.dataSource.query(
        `SELECT c."id", c."title" FROM "chats" c
          WHERE c."id" = ANY($1::uuid[]) AND c."workspace_id" = $2 AND c."deleted_at" IS NULL
            AND (c."created_by" = $3 OR EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" = $3))`,
        [chatIds, workspaceId, actor.userId],
      );
      const open = new Map(chats.map((chat) => [chat.id.toLowerCase(), chat]));
      for (const chatId of chatIds) {
        const chat = open.get(chatId.toLowerCase());
        out.set(`chat:${chatId.toLowerCase()}`, chat ? { name: chat.title?.trim() || NEW_CHAT, node: null, teamspace: null, private: false } : null);
      }
    }

    const routineIds = of('routine');
    if (routineIds.length) {
      const can = await this.folders.reach(workspaceId, actor.userId);
      const routines: Array<{ id: string; name: string; team_id: string }> = await this.dataSource.query(
        `SELECT "id", "name", "team_id" FROM "routines" WHERE "id" = ANY($1::uuid[]) AND "workspace_id" = $2`,
        [routineIds, workspaceId],
      );
      const open = new Map(routines.filter((routine) => this.folders.canRead(can, routine.team_id)).map((routine) => [routine.id.toLowerCase(), routine]));
      for (const routineId of routineIds) {
        const routine = open.get(routineId.toLowerCase());
        const team = routine ? reach.teamsById.get(routine.team_id) : undefined;
        out.set(`routine:${routineId.toLowerCase()}`, routine ? { name: routine.name, node: null, teamspace: team ? teamspaceOf(team) : null, private: false } : null);
      }
    }
    return out;
  }

  private nodeSnapshot(node: StorageNode, reach: Reach): FavoriteSnapshot {
    const team = reach.teamsByRoot.get(node.rootId.toLowerCase());
    const mine = reach.myFilesRoot !== null && node.rootId.toLowerCase() === reach.myFilesRoot.toLowerCase();
    return {
      name: node.name,
      node: { rootId: node.rootId, path: node.path, nodeKind: node.kind, mediaType: node.mediaType ?? null },
      teamspace: team && !mine ? teamspaceOf(team) : null,
      private: mine,
    };
  }

  private async reach(workspaceId: string, userId: string): Promise<Reach> {
    const [teams, myFilesRoot] = await Promise.all([
      this.dataSource.query(`SELECT "id", "name", "color", "icon", "root_id" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<TeamRow[]>,
      this.myFiles.rootOf(workspaceId, userId),
    ]);
    return {
      teamsByRoot: new Map(teams.map((team) => [team.root_id.toLowerCase(), team])),
      teamsById: new Map(teams.map((team) => [team.id, team])),
      myFilesRoot,
    };
  }

  /**
   * The nodes as the caller sees them now, by id: the storage service's answer with their token
   * (their team folders and their My files). `403` and `404` mean gone for them (null).
   * Anything else, or no token: StorageUnreachable.
   */
  private async nodes(actor: Actor, workspaceId: string, nodeIds: readonly string[]): Promise<Map<string, StorageNode | null>> {
    const found = new Map<string, StorageNode | null>();
    let token: string;
    try {
      ({ token } = await this.storageAccess.issue(actor, workspaceId, undefined, { myFiles: 'read' }));
    } catch (error) {
      throw new StorageUnreachable(error instanceof Error ? error.message : String(error));
    }
    const session = this.storage.withToken(token);
    for (let i = 0; i < nodeIds.length; i += LOOKUPS_AT_ONCE) {
      await Promise.all(
        nodeIds.slice(i, i + LOOKUPS_AT_ONCE).map(async (nodeId) => {
          try {
            found.set(nodeId, await session.node(nodeId));
          } catch (error) {
            if (error instanceof StorageError && (error.status === 403 || error.status === 404)) {
              found.set(nodeId, null);
              return;
            }
            throw new StorageUnreachable(error instanceof Error ? error.message : String(error));
          }
        }),
      );
    }
    return found;
  }
}

const teamspaceOf = (team: TeamRow) => ({ teamId: team.id, name: team.name, color: team.color, icon: team.icon });
