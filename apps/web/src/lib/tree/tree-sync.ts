import type { StorageClient } from "@/lib/storage/client";
import type { FeedStatus } from "@/lib/storage/feed";
import type { ChangeEvent } from "@/lib/storage/types";
import type { TreeStore } from "./tree-store";

export type TreeSyncStatus = "idle" | "loading" | "ready" | "error";

/** What the sync needs from a feed client: `FeedClient` in the app, a fake in tests. */
export interface TreeFeed {
  start(): void;
  stop(): void;
  reconnectNow(): void;
}

export interface TreeFeedHandlers {
  getCursor: () => string | null;
  onEvent: (event: ChangeEvent) => void;
  onStatusChange: (status: FeedStatus) => void;
  /** The feed stopped because its cursor is too old (4410): reload the tree and start it again. */
  onReloadRequired: () => void;
}

export interface TreeSyncOptions {
  storage: Pick<StorageClient, "getTree">;
  store: TreeStore;
  createFeed: (handlers: TreeFeedHandlers) => TreeFeed;
  /**
   * Events carry no size, hash or media type. After content changes, the tree is fetched
   * again (only what changed) once events stop arriving for this long. Default 1 s.
   */
  detailRefreshMs?: number;
  /** Retry delays while the first load fails: doubling from 1 s up to `maxRetryMs`. */
  maxRetryMs?: number;
}

export interface TreeSyncSnapshot {
  status: TreeSyncStatus;
  feed: FeedStatus;
  error: unknown;
}

/**
 * Keeps a tree store in step with the storage service: loads the full tree, then follows
 * the live feed from the tree's cursor. The feed resumes from the store's cursor after
 * every reconnect, so no change is missed or applied twice.
 */
export class TreeSync {
  readonly #storage: Pick<StorageClient, "getTree">;
  readonly #store: TreeStore;
  readonly #feed: TreeFeed;
  readonly #detailRefreshMs: number;
  readonly #maxRetryMs: number;
  readonly #listeners = new Set<() => void>();
  readonly #eventListeners = new Set<(event: ChangeEvent) => void>();

  #snapshot: TreeSyncSnapshot = { status: "idle", feed: "idle", error: null };
  #running = false;
  #generation = 0;
  #loadAttempt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #detailTimer: ReturnType<typeof setTimeout> | null = null;
  /** The cursor before the first content change that still needs details. */
  #detailSince: string | null | undefined = undefined;

  constructor(options: TreeSyncOptions) {
    this.#storage = options.storage;
    this.#store = options.store;
    this.#detailRefreshMs = options.detailRefreshMs ?? 1_000;
    this.#maxRetryMs = options.maxRetryMs ?? 30_000;
    this.#feed = options.createFeed({
      getCursor: () => this.#store.getState().cursor,
      onEvent: (event) => this.#onEvent(event),
      onStatusChange: (feed) => this.#update({ feed }),
      onReloadRequired: () => {
        if (!this.#running) return;
        this.#loadAttempt = 0;
        void this.#loadFull(this.#generation);
      },
    });
  }

  get snapshot(): TreeSyncSnapshot {
    return this.#snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Every change event from the live feed, after it is applied to the tree. */
  subscribeEvents(listener: (event: ChangeEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  /** Loads the tree, then follows the feed. Retries with backoff while loading fails. */
  start(): Promise<void> {
    if (this.#running) return Promise.resolve();
    this.#running = true;
    this.#loadAttempt = 0;
    return this.#loadFull(++this.#generation);
  }

  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#generation++;
    this.#feed.stop();
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    if (this.#detailTimer) clearTimeout(this.#detailTimer);
    this.#retryTimer = null;
    this.#detailTimer = null;
    this.#detailSince = undefined;
    this.#update({ status: "idle" });
  }

  /** Fetches what changed since the store's cursor (or since `since`) and merges it. */
  async refresh(since: string | null = this.#store.getState().cursor): Promise<void> {
    if (!this.#store.getState().loaded) return;
    const generation = this.#generation;
    const response = await this.#storage.getTree(since);
    if (generation === this.#generation) this.#store.load(response);
  }

  /** Skips waiting, for example when the browser comes back online. */
  reconnectNow(): void {
    if (!this.#running) return;
    if (this.#retryTimer) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
      void this.#loadFull(this.#generation);
      return;
    }
    this.#feed.reconnectNow();
  }

  async #loadFull(generation: number): Promise<void> {
    this.#update({ status: "loading", error: null });
    try {
      const response = await this.#storage.getTree();
      if (generation !== this.#generation) return;
      this.#store.load(response);
      this.#update({ status: "ready", error: null });
      this.#feed.start();
    } catch (error) {
      if (generation !== this.#generation) return;
      this.#update({ status: "error", error });
      const delay = Math.min(this.#maxRetryMs, 1_000 * 2 ** this.#loadAttempt++);
      this.#retryTimer = setTimeout(() => {
        this.#retryTimer = null;
        if (generation === this.#generation) void this.#loadFull(generation);
      }, delay);
    }
  }

  #onEvent(event: ChangeEvent): void {
    const before = this.#store.getState().cursor;
    this.#store.applyEvent(event);
    const applied = this.#store.getState().cursor !== before;
    const contentChanged =
      event.nodeKind === "file" && (event.kind === "create" || event.kind === "update" || event.kind === "restore");
    // Events carry the size and media type; only older servers need a fetch for the details.
    if (contentChanged && applied && event.size === undefined) this.#scheduleDetails(before);
    if (applied) {
      for (const listener of this.#eventListeners) {
        try {
          listener(event);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    }
  }

  #scheduleDetails(before: string | null): void {
    if (this.#detailSince === undefined) this.#detailSince = before;
    if (this.#detailTimer) clearTimeout(this.#detailTimer);
    this.#detailTimer = setTimeout(() => {
      this.#detailTimer = null;
      const since = this.#detailSince ?? null;
      this.#detailSince = undefined;
      // Best effort: the tree is already right; this only fills in sizes and hashes.
      this.refresh(since).catch(() => {});
    }, this.#detailRefreshMs);
  }

  #update(patch: Partial<TreeSyncSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }
}
