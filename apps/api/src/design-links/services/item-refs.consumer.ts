import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';
import { CHANGES_STREAM, parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { TaskStorageService } from '../../tasks/services/task-storage.js';
import { type RefChange, refRowsInside } from '../lib/item-refs.js';

/** The consumer group for item refs on `otterflo:changes` (contracts/change-events.md). */
export const ITEM_REFS_GROUP = 'api-item-refs';

const BATCH = 200;
/** Nodes looked up in storage at once, when a folder's contents can't be listed. */
const LOOKUPS = 10;
const BLOCK_MS = 5_000;
const RETRY_IDLE_MS = 15_000;
const CLAIM_EVERY_MS = 10_000;

/** A row of item_icons or task_design_links, by the node it names. */
interface RefRow {
  node_id: string;
  root_id: string;
  path: string;
}

/**
 * Keeps what names a node by id following it (contracts/icons-and-design-links.md, "Clean-up and
 * following"): item_icons rows and task_design_links' designs. Node ids survive renames and moves,
 * so only each row's `path` and root change; a delete removes the rows whose nodes are gone.
 * Reads `otterflo:changes` with the group `api-item-refs`, made at the stream's end.
 */
@Injectable()
export class ItemRefsConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ItemRefsConsumer.name);
  private readonly consumer = `${ITEM_REFS_GROUP}-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: TaskStorageService,
  ) {}

  onApplicationBootstrap(): void {
    this.redis = this.redisService.client.duplicate({ maxRetriesPerRequest: null });
    this.redis.on('error', () => undefined);
    this.running = true;
    this.loop = this.run();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    this.redis?.disconnect();
    await this.loop;
  }

  private async run(): Promise<void> {
    let lastClaim = 0;
    let groupReady = false;
    let ownPendingDone = false;
    while (this.running) {
      try {
        if (!groupReady) groupReady = await this.ensureGroup();
        if (!ownPendingDone) {
          ownPendingDone = (await this.read('0')) === 0;
          continue;
        }
        if (Date.now() - lastClaim > CLAIM_EVERY_MS) {
          lastClaim = Date.now();
          await this.claimIdle();
        }
        await this.read('>');
      } catch (error) {
        if (!this.running) break;
        if (String(error).includes('NOGROUP')) {
          groupReady = false;
          ownPendingDone = false;
        }
        this.logger.warn(`Item refs: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, ITEM_REFS_GROUP, '$', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  private async read(from: '0' | '>'): Promise<number> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', ITEM_REFS_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', ITEM_REFS_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    return this.apply(reply?.[0]?.[1] ?? []);
  }

  private async claimIdle(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(CHANGES_STREAM, ITEM_REFS_GROUP, this.consumer, RETRY_IDLE_MS, cursor, 'COUNT', BATCH)) as [
        string,
        StreamEntry[],
      ];
      await this.apply(entries);
      cursor = next;
    } while (cursor !== '0-0' && this.running);
  }

  /** Applies each entry in order, acknowledging each once applied; a failure leaves it to be retried. */
  private async apply(entries: StreamEntry[]): Promise<number> {
    for (const entry of entries) {
      const event = Array.isArray(entry?.[1]) ? parseChangeEntry(entry[1]) : null;
      const change = event ? refChangeOf(event) : null;
      if (change) await this.applyChange(change);
      await this.redis!.xack(CHANGES_STREAM, ITEM_REFS_GROUP, entry[0]);
    }
    return entries.length;
  }

  /** One change event, applied to item_icons and task_design_links. */
  async applyChange(change: RefChange): Promise<void> {
    if (change.kind !== 'rename' && change.kind !== 'move' && change.kind !== 'delete') return;
    if (!(await this.hasRows(change.workspaceId))) return;
    if (change.kind === 'delete') {
      await this.deleted(change);
      return;
    }
    if (change.path !== null) await this.setPlace(change.workspaceId, [{ node_id: change.nodeId, root_id: change.rootId, path: change.path }]);
    if (change.nodeKind === 'folder') await this.followFolder(change);
  }

  private async hasRows(workspaceId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM item_icons WHERE workspace_id = $1 UNION ALL SELECT 1 FROM task_design_links WHERE workspace_id = $1 LIMIT 1`,
      [workspaceId],
    );
    return rows.length > 0;
  }

  /** New places for nodes that have rows, by node id. */
  private async setPlace(workspaceId: string, nodes: RefRow[]): Promise<void> {
    if (!nodes.length) return;
    const params = [workspaceId, nodes.map((n) => n.node_id), nodes.map((n) => n.root_id), nodes.map((n) => n.path)];
    await this.dataSource.query(
      `UPDATE item_icons r SET path = v.path, root_id = v.root_id
       FROM unnest($2::uuid[], $3::uuid[], $4::text[]) AS v(node_id, root_id, path)
       WHERE r.workspace_id = $1 AND r.node_id = v.node_id AND (r.path IS DISTINCT FROM v.path OR r.root_id IS DISTINCT FROM v.root_id)`,
      params,
    );
    await this.dataSource.query(
      `UPDATE task_design_links r SET design_path = v.path, design_root_id = v.root_id
       FROM unnest($2::uuid[], $3::uuid[], $4::text[]) AS v(node_id, root_id, path)
       WHERE r.workspace_id = $1 AND r.design_node_id = v.node_id AND (r.design_path IS DISTINCT FROM v.path OR r.design_root_id IS DISTINCT FROM v.root_id)`,
      params,
    );
  }

  /** A folder renamed or moved: the rows inside it get their new paths from a listing of it, read as Otterflo. */
  private async followFolder(change: RefChange): Promise<void> {
    // Otterflo never reaches a private root: rows there keep their path until their own node's next event.
    if (isPrivateRootId(change.rootId)) {
      await this.leftForPrivate(change);
      return;
    }
    const storage = await this.storage.forIndex(change.workspaceId, change.rootId);
    const { nodes } = await storage.files.list({ under: change.nodeId });
    const ids = nodes.map((node) => node.id);
    if (!ids.length) return;
    const known: Array<{ node_id: string }> = await this.dataSource.query(
      `SELECT node_id FROM item_icons WHERE workspace_id = $1 AND node_id = ANY($2::uuid[])
       UNION SELECT design_node_id FROM task_design_links WHERE workspace_id = $1 AND design_node_id = ANY($2::uuid[])`,
      [change.workspaceId, ids],
    );
    const wanted = new Set(known.map((row) => row.node_id));
    await this.setPlace(
      change.workspaceId,
      nodes.filter((node) => wanted.has(node.id)).map((node) => ({ node_id: node.id, root_id: node.rootId, path: node.path })),
    );
  }

  /**
   * A folder moved out of a team folder into a private root, where it can't be listed: what the
   * team folder doesn't hold any more went with it. Those rows get the private root, so nobody who
   * opens the team folder is told of them; their paths stay as they were.
   */
  private async leftForPrivate(change: RefChange): Promise<void> {
    if (!change.fromRootId || isPrivateRootId(change.fromRootId)) return;
    const rows: RefRow[] = await this.dataSource.query(
      `SELECT node_id, root_id, path FROM item_icons WHERE workspace_id = $1 AND root_id = $2
       UNION SELECT design_node_id, design_root_id, design_path FROM task_design_links WHERE workspace_id = $1 AND design_root_id = $2`,
      [change.workspaceId, change.fromRootId],
    );
    if (!rows.length) return;
    const storage = await this.storage.forIndex(change.workspaceId, change.fromRootId);
    for (let i = 0; i < rows.length; i += LOOKUPS) {
      const batch = rows.slice(i, i + LOOKUPS);
      const found = await Promise.all(batch.map((row) => storage.node(row.node_id)));
      await this.setPlace(change.workspaceId, batch.filter((_, at) => !found[at]).map((row) => ({ ...row, root_id: change.rootId })));
    }
  }

  /**
   * A node deleted: its own rows go, and so do the rows of nodes inside a deleted folder, each
   * once storage says it is gone (a folder at that path again keeps the rows of what is there).
   */
  private async deleted(change: RefChange): Promise<void> {
    const rows: RefRow[] = await this.dataSource.query(
      `SELECT node_id, root_id, path FROM item_icons
       WHERE workspace_id = $1 AND (node_id = $2 OR ($3::text IS NOT NULL AND (lower(path) = lower($3) OR starts_with(lower(path), lower($3) || '/'))))
       UNION SELECT design_node_id, design_root_id, design_path FROM task_design_links
       WHERE workspace_id = $1 AND (design_node_id = $2 OR ($3::text IS NOT NULL AND (lower(design_path) = lower($3) OR starts_with(lower(design_path), lower($3) || '/'))))`,
      [change.workspaceId, change.nodeId, change.nodeKind === 'folder' ? change.path : null],
    );
    const candidates = refRowsInside(rows, change);
    const gone: string[] = [];
    for (const row of candidates) {
      if (row.node_id === change.nodeId) {
        gone.push(row.node_id);
        continue;
      }
      if (isPrivateRootId(row.root_id)) continue;
      const storage = await this.storage.forIndex(change.workspaceId, row.root_id);
      if (!(await storage.node(row.node_id))) gone.push(row.node_id);
    }
    if (!gone.length) return;
    await this.dataSource.query(`DELETE FROM item_icons WHERE workspace_id = $1 AND node_id = ANY($2::uuid[])`, [change.workspaceId, gone]);
    await this.dataSource.query(`DELETE FROM task_design_links WHERE workspace_id = $1 AND design_node_id = ANY($2::uuid[])`, [change.workspaceId, gone]);
  }
}

/** The parts of a change event this consumer reads, or null for one it can't use. */
function refChangeOf(event: Record<string, unknown>): RefChange | null {
  const { workspaceId, nodeId, rootId, fromRootId, kind, nodeKind } = event;
  if (typeof workspaceId !== 'string' || !isUuid(workspaceId) || typeof nodeId !== 'string' || !isUuid(nodeId)) return null;
  if (typeof rootId !== 'string' || typeof kind !== 'string' || (nodeKind !== 'file' && nodeKind !== 'folder')) return null;
  return {
    workspaceId,
    nodeId,
    rootId,
    fromRootId: typeof fromRootId === 'string' && isUuid(fromRootId) ? fromRootId : null,
    kind,
    nodeKind,
    path: typeof event.path === 'string' ? event.path : null,
  };
}
