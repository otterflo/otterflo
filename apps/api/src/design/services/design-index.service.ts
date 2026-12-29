import { type BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { isManifestName, MANIFEST_FILE } from '@otterflo/design';
import type { DataSource, Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import { saveIconRow } from '../../item-icons/lib/icon-rows.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { SystemStorageService } from '../../tokens/services/system-storage.service.js';
import { User } from '../../users/entities/user.entity.js';
import { DesignError, DesignFiles, type DesignRef, type Renamer } from '../lib/design-files.js';
import { INDEX_DEBOUNCE_MS, type Refreshed, refreshDesign, systemKitReader } from '../lib/design-index.js';

/** How long a write of this service's own is remembered, so its change event isn't heard as news. */
const OWN_WRITES_MS = 60_000;

interface Pending {
  workspaceId: string;
  /** The design folder's node id or path. */
  ref: string;
  /** Who the refresh acts as: the person whose change it follows. */
  userId: string;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  /** A change came in while it ran: run again after. */
  again: boolean;
}

/**
 * Keeps each design's own files current (contracts/design.md, "Marked by design.json"): after a
 * change Otterflo makes (the design tools, REST) or hears of (the storage change feed:
 * DesignChangesConsumer), it names artboard files after their artboards, records them in
 * design.json, and rewrites index.html, at most once every 2 seconds per design.
 *
 * The person whose change it follows must still see the design. Then index.html and design.json's
 * bookkeeping are Otterflo's own writes, made as "Otterflo" (SystemStorageService) with a token
 * that lists, reads and writes the design's team folder alone, and reads the brand kit only in
 * that team folder or General. A design in a private root (My files) is written as the person:
 * Otterflo never reaches private roots. A file renamed after its artboard is renamed as the author
 * of the artboard's last change (the person, and the agent when one wrote it), so the rename shows
 * in the history with the change it came from.
 */
@Injectable()
export class DesignIndexService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(DesignIndexService.name);
  private readonly pending = new Map<string, Pending>();
  private readonly own = new Map<string, number>();
  private closed = false;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storageAccess: StorageAccessService,
    private readonly system: SystemStorageService,
    private readonly storage: StoragePublicClient,
  ) {}

  beforeApplicationShutdown(): void {
    this.closed = true;
    for (const pending of this.pending.values()) if (pending.timer) clearTimeout(pending.timer);
    this.pending.clear();
  }

  /**
   * Refreshes the design at `ref` (its folder's node id or workspace path) within 2 seconds, as
   * `userId`. Changes that come in meanwhile join that refresh. Never throws.
   */
  schedule(workspaceId: string, ref: string, userId: string): void {
    if (this.closed || !isUuid(userId)) return;
    const key = `${workspaceId}:${ref.toLowerCase()}`;
    const pending = this.pending.get(key);
    if (pending) {
      pending.userId = userId;
      if (pending.running) pending.again = true;
      return;
    }
    const entry: Pending = { workspaceId, ref, userId, timer: null, running: false, again: false };
    this.pending.set(key, entry);
    this.arm(key, entry);
  }

  private arm(key: string, entry: Pending): void {
    entry.timer = setTimeout(() => void this.fire(key, entry), INDEX_DEBOUNCE_MS);
    entry.timer.unref?.();
  }

  private async fire(key: string, entry: Pending): Promise<void> {
    entry.timer = null;
    entry.running = true;
    try {
      await this.refresh(entry.workspaceId, entry.ref, entry.userId);
    } catch (error) {
      this.logger.warn(`Could not refresh the design ${entry.ref}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      entry.running = false;
      if (entry.again && !this.closed) {
        entry.again = false;
        this.arm(key, entry);
      } else {
        this.pending.delete(key);
      }
    }
  }

  /**
   * A deleted folder came back, which is one event whatever is in it (contracts/change-events.md,
   * "Restores"): refreshes the designs in it, and itself when it is one, as `userId`. Lists lost
   * their icons when it was deleted, and its name may be another one now. One design at a time,
   * since there may be hundreds. Never throws.
   */
  async cameBack(workspaceId: string, folderId: string, userId: string): Promise<void> {
    const warn = (what: string, error: unknown) => this.logger.warn(`Could not refresh ${what}: ${error instanceof Error ? error.message : String(error)}`);
    try {
      const actor = await this.actorOf(workspaceId, userId);
      const session = actor && (await this.session(actor, workspaceId, undefined));
      if (!session) return;
      const { nodes } = await session.list({ under: folderId, match: MANIFEST_FILE });
      for (const node of nodes) {
        if (this.closed) return;
        if (node.kind !== 'file' || !isManifestName(node.name) || !node.parentId) continue;
        await this.refresh(workspaceId, node.parentId, userId).catch((error) => warn(`the design of ${node.id}`, error));
      }
    } catch (error) {
      warn(`the designs in ${folderId}, which came back`, error);
    }
  }

  /** Whether a storage change is one of this service's own writes (heard back from the change feed). */
  isOwn(event: { nodeId?: unknown; version?: unknown; kind?: unknown; name?: unknown }): boolean {
    const now = Date.now();
    for (const [key, until] of this.own) if (until < now) this.own.delete(key);
    if (typeof event.nodeId !== 'string') return false;
    if (event.kind === 'rename' && typeof event.name === 'string') return this.own.has(`${event.nodeId}>${event.name.toLowerCase()}`);
    return typeof event.version === 'number' && this.own.has(`${event.nodeId}@${event.version}`);
  }

  private remember(nodes: Array<StorageNode | null>, renamed: StorageNode[]): void {
    const until = Date.now() + OWN_WRITES_MS;
    for (const node of nodes) if (node && typeof node.version === 'number') this.own.set(`${node.id}@${node.version}`, until);
    for (const node of renamed) this.own.set(`${node.id}>${node.name.toLowerCase()}`, until);
  }

  /** Refreshes the design now, as `userId`. Null when it isn't a design they can see, or they aren't a member. */
  async refresh(workspaceId: string, ref: string, userId: string): Promise<Refreshed | null> {
    const actor = await this.actorOf(workspaceId, userId);
    if (!actor) return null;
    const session = await this.session(actor, workspaceId, undefined);
    if (!session) return null;
    const sessions = new Map<string, Promise<StorageSession | null>>();
    // A rename keeps the author of the artboard's last change: the person, with the agent that wrote it.
    const renamer: Renamer = async (node) => {
      const by: Author | undefined = node.updatedBy;
      if (!by || !isUuid(by.userId)) return session;
      const key = `${by.userId}:${by.agent?.id ?? ''}`;
      let found = sessions.get(key);
      if (!found) {
        found = (async () => {
          const author = by.userId === userId ? actor : await this.actorOf(workspaceId, by.userId);
          return author ? this.session(author, workspaceId, by.agent ? { id: by.agent.id, name: by.agent.name } : undefined) : null;
        })();
        sessions.set(key, found);
      }
      return (await found) ?? session;
    };
    try {
      // The person must see it: the refresh follows their change.
      const design: DesignRef = await new DesignFiles(session).resolve(ref);
      // Otterflo's own files are Otterflo's, in a team folder; a private root, which Otterflo never reaches, stays the person's.
      const rootId = design.node.rootId;
      const otterflo = await this.system.forTeamFolder(workspaceId, rootId, ['list', 'read', 'write']);
      const refreshed = otterflo
        ? await refreshDesign(new DesignFiles(otterflo), design.node.id, { renamer, kitReader: systemKitReader(this.system, workspaceId, rootId) })
        : await refreshDesign(new DesignFiles(session), design.node.id, { renamer });
      this.remember([refreshed.manifest, refreshed.index], refreshed.renamed);
      // design.json is the truth for a design's icon; lists read this copy (contracts/icons-and-design-links.md).
      await this.copyIcon(workspaceId, refreshed);
      return refreshed;
    } catch (error) {
      // Not a design (any more), or gone: nothing to keep.
      if (error instanceof DesignError && (error.status === 400 || error.status === 403 || error.status === 404)) return null;
      throw error;
    }
  }

  /** Keeps item_icons' copy of the design's icon in step with its design.json. Never throws. */
  async copyIcon(workspaceId: string, refreshed: Pick<Refreshed, 'design' | 'icon'>): Promise<void> {
    const { node } = refreshed.design;
    try {
      await saveIconRow((sql, params) => this.dataSource.query(sql, params), workspaceId, { id: node.id, rootId: node.rootId, path: refreshed.design.path }, refreshed.icon, 'design', null);
    } catch (error) {
      this.logger.warn(`Could not keep the icon of the design ${node.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async actorOf(workspaceId: string, userId: string): Promise<Actor | null> {
    if (!isUuid(userId)) return null;
    const user = await this.users.findOneBy({ id: userId });
    if (!user) return null;
    return { userId: user.id, name: user.name, email: user.email, image: user.image ?? null, apiKey: null, activeWorkspaceId: workspaceId };
  }

  /** The person's own access (their My files included), as an agent when one is given. Null when they aren't a member. */
  private async session(actor: Actor, workspaceId: string, agent: ActingAgent | undefined): Promise<StorageSession | null> {
    try {
      const { token } = await this.storageAccess.issue(actor, workspaceId, agent, { myFiles: 'write' });
      return this.storage.withToken(token);
    } catch (error) {
      if (error instanceof StorageError && error.unavailable) throw error;
      return null;
    }
  }
}
