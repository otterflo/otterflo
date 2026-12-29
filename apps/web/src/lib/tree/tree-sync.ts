import type { StorageClient } from "@/lib/storage/client";
import type { FeedStatus } from "@/lib/storage/feed";
import type { ChangeEvent, FeedEvent } from "@/lib/storage/types";
import { cameBack, comesIntoView, isAfter, leavesView, pathOf, type TreeState } from "./tree-state";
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
  onEvent: (event: FeedEvent) => void;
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
  /**
   * Runs `flush` once before the next frame; returns a cancel function. Events wait for it, so a
   * burst of them copies the tree once. Default: `nextFrame`.
   */
  scheduleFlush?: (flush: () => void) => () => void;
  /**
   * How many events may wait for a frame. Past that (a tab hidden for hours while agents work),
   * the waiting events are dropped and the tree loads what changed since its cursor instead.
   */
  maxPending?: number;
}

/** How long events wait when no frame comes: a hidden tab draws none. */
export const FRAME_FALLBACK_MS = 250;

/**
 * Runs `flush` once, at the next frame or after `FRAME_FALLBACK_MS`, whichever comes first. A tab
 * hidden while a frame is pending never draws it, so the timer makes sure the events still land.
 * Returns a cancel function.
 */
export function nextFrame(flush: () => void): () => void {
  let done = false;
  const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => run()) : null;
  const timer = setTimeout(() => run(), FRAME_FALLBACK_MS);
  function cancel() {
    done = true;
    if (frame !== null) cancelAnimationFrame(frame);
    clearTimeout(timer);
  }
  function run() {
    if (done) return;
    cancel();
    flush();
  }
  return cancel;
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
  readonly #scheduleFlush: (flush: () => void) => () => void;
  readonly #maxPending: number;
  readonly #listeners = new Set<() => void>();
  readonly #eventListeners = new Set<(event: ChangeEvent) => void>();

  #snapshot: TreeSyncSnapshot = { status: "idle", feed: "idle", error: null };
  #running = false;
  #generation = 0;
  #loadAttempt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #detailTimer: ReturnType<typeof setTimeout> | null = null;
  /** The cursor before the first change that still has to be asked for. */
  #detailSince: string | null | undefined = undefined;
  /** Events from the feed waiting for the next frame, in order. */
  #pending: FeedEvent[] = [];
  #cancelFlush: (() => void) | null = null;
  /** A load of what changed, standing in for events that waited too long; and whether another is due. */
  #catchingUp: Promise<void> | null = null;
  #catchUpAgain = false;

  constructor(options: TreeSyncOptions) {
    this.#storage = options.storage;
    this.#store = options.store;
    this.#detailRefreshMs = options.detailRefreshMs ?? 1_000;
    this.#maxRetryMs = options.maxRetryMs ?? 30_000;
    this.#scheduleFlush = options.scheduleFlush ?? nextFrame;
    this.#maxPending = options.maxPending ?? 2_000;
    this.#feed = options.createFeed({
      // Events waiting for the next frame count: the feed resumes after them, not before.
      getCursor: () => this.#cursor(),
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

  /**
   * Every change event from the live feed, after it is applied to the tree. A move out of view
   * comes with the node's last name and path.
   */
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
    this.#dropPending();
    this.#update({ status: "idle" });
  }

  /** Fetches what changed since the store's cursor (or since `since`) and merges it. */
  async refresh(since: string | null = this.#store.getState().cursor): Promise<void> {
    if (!this.#store.getState().loaded) return;
    const generation = this.#generation;
    const response = await this.#storage.getTree(since);
    if (generation !== this.#generation) return;
    const { cursor } = this.#store.getState();
    this.#store.load(response);
    // Events went into the tree while the answer was on its way, and its older rows went over them.
    if (this.#running && cursor !== null && isAfter(Number(cursor), response.cursor)) this.#scheduleDetails(response.cursor);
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
    // The full tree replaces whatever was waiting; the feed then follows it from its cursor.
    this.#dropPending();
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

  #cursor(): string | null {
    const cursor = this.#store.getState().cursor;
    const last = this.#pending[this.#pending.length - 1];
    return last && isAfter(last.seq, cursor) ? String(last.seq) : cursor;
  }

  #onEvent(event: FeedEvent): void {
    if (!this.#running) return;
    this.#pending.push(event);
    if (this.#pending.length > this.#maxPending) {
      this.#catchUp();
      return;
    }
    this.#cancelFlush ??= this.#scheduleFlush(() => this.#flush());
  }

  /**
   * Too many events waited for a frame: drop them, and load what changed since the tree's cursor
   * in one request instead. A failed load reloads the whole tree.
   */
  #catchUp(): void {
    this.#dropPending();
    if (this.#catchingUp) {
      this.#catchUpAgain = true;
      return;
    }
    const generation = this.#generation;
    this.#catchingUp = this.refresh()
      .catch(() => {
        if (generation === this.#generation && this.#running) return this.#loadFull(generation);
      })
      .finally(() => {
        this.#catchingUp = null;
        if (this.#catchUpAgain && generation === this.#generation && this.#running) {
          this.#catchUpAgain = false;
          this.#catchUp();
        }
      });
  }

  #dropPending(): void {
    this.#cancelFlush?.();
    this.#cancelFlush = null;
    this.#pending = [];
  }

  /** Applies the events that arrived since the last frame, in one change to the tree. */
  #flush(): void {
    this.#cancelFlush = null;
    const events = this.#pending;
    this.#pending = [];
    if (!this.#running || events.length === 0) return;

    const before = this.#store.getState();
    // The events the tree doesn't have yet, each with the cursor before it.
    const fresh: { event: FeedEvent; since: string | null }[] = [];
    let cursor = before.cursor;
    for (const event of events) {
      if (!isAfter(event.seq, cursor)) continue;
      fresh.push({ event, since: cursor });
      cursor = String(event.seq);
    }
    if (fresh.length === 0) return;
    this.#store.applyEvents(fresh.map((item) => item.event));

    // An event that brings nodes it doesn't name: load what changed since just before it.
    const intoView = fresh.find((item) => comesIntoView(before, item.event));
    if (intoView) {
      const since = intoView.since;
      this.refresh(since).catch(() => this.#scheduleDetails(since));
    }

    const seen = new Map<string, { name: string; path: string }>();
    const deleted = new Set<string>();
    for (const { event, since } of fresh) {
      if (event.kind === "delete") deleted.add(event.nodeId);
      const contentChanged =
        event.nodeKind === "file" && (event.kind === "create" || event.kind === "update" || event.kind === "restore");
      // Events carry the size and media type; only older servers need a fetch for the details. And
      // a deleted file that came back does: it has the author and times of its last version. It may
      // have been saved, deleted and brought back since the last frame.
      const isBack = cameBack(before, event) || (event.kind === "restore" && deleted.has(event.nodeId));
      if (contentChanged && (event.size === undefined || isBack)) this.#scheduleDetails(since);
      const told = this.#told(event, before, seen);
      if (told) this.#tell(told);
    }
  }

  /**
   * The event as subscribers hear it. A move out of view, sent without where it went, keeps the
   * name and path this client last saw; one for a node it never saw isn't told.
   */
  #told(event: FeedEvent, before: TreeState, seen: Map<string, { name: string; path: string }>): ChangeEvent | null {
    const lastSeen = seen.get(event.nodeId);
    if (event.name !== null && event.path !== null) {
      if (!leavesView(before.nodes, event)) seen.set(event.nodeId, { name: event.name, path: event.path });
      return { ...event, name: event.name, path: event.path };
    }
    const node = before.nodes.get(event.nodeId);
    const known = lastSeen ?? (node ? { name: node.name, path: pathOf(before, node.id) ?? node.path } : null);
    return known ? { ...event, ...known } : null;
  }

  #tell(event: ChangeEvent): void {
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

  /** Asks in a moment what changed since `before`, or since an earlier cursor that waits already (`null`: everything). */
  #scheduleDetails(before: string | null): void {
    const waiting = this.#detailSince;
    if (waiting === undefined || (waiting !== null && (before === null || isAfter(Number(waiting), before)))) this.#detailSince = before;
    if (this.#detailTimer) clearTimeout(this.#detailTimer);
    this.#detailTimer = setTimeout(() => {
      this.#detailTimer = null;
      const since = this.#detailSince ?? null;
      this.#detailSince = undefined;
      // Best effort: names and places are right already, unless an answer came too late (`refresh`).
      this.refresh(since).catch(() => {});
    }, this.#detailRefreshMs);
  }

  #update(patch: Partial<TreeSyncSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }
}
