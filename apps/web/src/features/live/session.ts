import { LiveClient, newTabId, probeLive, type LiveSocket, type LiveStatus, type LiveTokenSource } from "@/lib/live/live-client";
import type { PresenceRoom } from "@/lib/live/presence-room";
import { PresenceStore } from "@/lib/live/presence";
import type { ClientView, PresenceState } from "@/lib/live/protocol";
import { AgentPresenceStore } from "./agent-presence";
import { followReducer, IDLE, type FollowEffect, type FollowEvent, type FollowState, type FollowTarget, type StopReason } from "./follow";

/*
 * One workspace's live view in this tab: the socket, who's here, agents present, and following.
 * The live overlay (./live-overlay.tsx) makes one per workspace and keeps it running; screens read
 * it through ./hooks.ts. Rooms are opened by the screens that show a file.
 */

/** Input in the last minute keeps a visible tab `active`. */
export const IDLE_AFTER_MS = 60_000;

const TAB_KEY = "otterflo.live.tab";
let tab: string | null = null;

/**
 * The id a page load takes from what sessionStorage holds: the stored one when its page let go of
 * it (a reload), else a fresh one (a first visit, or a duplicated tab whose first tab still holds
 * the id).
 */
export function pickTabId(stored: string | null, fresh: () => string): string {
  try {
    const parsed = stored ? (JSON.parse(stored) as { id?: unknown; held?: unknown }) : null;
    if (parsed && typeof parsed.id === "string" && parsed.id.length >= 8 && parsed.id.length <= 64 && parsed.held !== true) return parsed.id;
  } catch {
    // Unreadable: a fresh one.
  }
  return fresh();
}

/**
 * This tab's id for the live socket: kept in sessionStorage, so a reload comes back as the same
 * session (faces don't flicker). A duplicated browser tab copies sessionStorage while the first
 * tab still holds the id, so it takes a fresh one: the id is marked held while a page has it, and
 * released when the page goes (`pagehide`).
 */
export function liveTabId(): string {
  if (tab) return tab;
  const storage = typeof sessionStorage === "undefined" ? null : sessionStorage;
  let id: string;
  try {
    id = pickTabId(storage?.getItem(TAB_KEY) ?? null, newTabId);
    const hold = (held: boolean) => storage?.setItem(TAB_KEY, JSON.stringify({ id, held }));
    hold(true);
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", () => hold(false));
      window.addEventListener("pageshow", () => hold(true));
    }
  } catch {
    // No sessionStorage: one id for this page load.
    id = newTabId();
  }
  tab = id;
  return id;
}

export interface LiveSessionOptions {
  workspaceId: string;
  me: { userId: string; name: string };
  tokens: LiveTokenSource;
  /** The fake server's sockets in tests and with `VITE_LIVE=fake`. */
  createSocket?: (url: string, protocols: string[]) => LiveSocket;
  probe?: (storageUrl: string) => Promise<"off" | "unknown">;
  now?: () => number;
  /** Loads the presence room's code (Yjs's awareness); tests pass their own. */
  loadPresenceRoom?: () => Promise<{ PresenceRoom: typeof PresenceRoom }>;
}

interface PresenceRoomEntry {
  room: Promise<PresenceRoom>;
  users: number;
  /** Set while nobody holds it: the room goes when this fires, unless someone takes it first. */
  closing: ReturnType<typeof setTimeout> | null;
}

export class LiveSession {
  readonly workspaceId: string;
  readonly me: { userId: string; name: string };
  readonly client: LiveClient;
  readonly presence: PresenceStore;
  readonly agents: AgentPresenceStore;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  #status: LiveStatus = "idle";
  #follow: FollowState = IDLE;
  #opener: ((effect: FollowEffect) => void) | null = null;
  #view: ClientView = { activity: "" };
  #state: PresenceState = "active";
  #lastInput: number;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #started = false;
  readonly #presenceRooms = new Map<string, PresenceRoomEntry>();
  readonly #loadPresenceRoom: () => Promise<{ PresenceRoom: typeof PresenceRoom }>;
  #presenceRoomCode: Promise<{ PresenceRoom: typeof PresenceRoom }> | null = null;

  constructor(options: LiveSessionOptions) {
    this.workspaceId = options.workspaceId;
    this.me = options.me;
    this.#now = options.now ?? (() => Date.now());
    this.#lastInput = this.#now();
    this.#loadPresenceRoom = options.loadPresenceRoom ?? (() => import("@/lib/live/presence-room"));
    this.presence = new PresenceStore(options.me.userId);
    this.agents = new AgentPresenceStore({ now: this.#now });
    this.client = new LiveClient({
      tokens: options.tokens,
      tab: liveTabId(),
      createSocket: options.createSocket,
      probe: options.probe ?? ((url) => probeLive(url)),
      onStatusChange: (status) => {
        this.#status = status;
        // Nobody is shown while live is down: faces would be stale.
        if (status !== "live") this.presence.clear();
        this.#emit();
      },
      onMessage: (message) => this.presence.apply(message),
    });
  }

  get status(): LiveStatus {
    return this.#status;
  }

  get follow(): FollowState {
    return this.#follow;
  }

  get view(): ClientView {
    return this.#view;
  }

  /** The server's id for this tab's session. */
  get sessionId(): string | null {
    return this.client.session;
  }

  start(): void {
    if (this.#started) return;
    this.#started = true;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.#onVisibility);
      for (const type of ["pointerdown", "keydown", "wheel", "pointermove"] as const) window.addEventListener(type, this.#onInput, { passive: true, capture: true });
      window.addEventListener("online", this.#onOnline);
    }
    this.#state = this.#currentState();
    this.client.setPresence(this.#state, this.#view);
    this.#armIdle();
    this.client.start();
  }

  stop(): void {
    if (!this.#started) return;
    this.#started = false;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.#onVisibility);
      for (const type of ["pointerdown", "keydown", "wheel", "pointermove"] as const) window.removeEventListener(type, this.#onInput, { capture: true });
      window.removeEventListener("online", this.#onOnline);
    }
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
    for (const { room, closing } of this.#presenceRooms.values()) {
      if (closing) clearTimeout(closing);
      void room.then((each) => each.destroy());
    }
    this.#presenceRooms.clear();
    this.client.stop();
    this.agents.dispose();
  }

  /** Where this tab is: the shell activity and the file open in it. */
  setView(view: ClientView): void {
    const next = { activity: view.activity, node: view.node ?? null };
    if (next.activity === this.#view.activity && (next.node ?? null) === (this.#view.node ?? null)) return;
    this.#view = next;
    this.client.setPresence(this.#state, next);
    this.dispatchFollow({ type: "navigated", place: { activity: next.activity, node: next.node ?? null } });
    this.#emit();
  }

  /**
   * A presence room for a file, shared by everyone in this tab who shows it. Its code (Yjs's
   * awareness) loads with the first one, out of the app's first bundle.
   *
   * One room per file, ever: the client keeps one listener per file, so a second room for the
   * same file would take the first one's place and, when it went, leave for both. A room nobody
   * holds goes a moment later, not at once, so a screen that lets go and takes it again in the
   * same breath (React's double mount, a quick remount) keeps the one it had. The code is loaded
   * once, so rooms are made in the order they were asked for.
   */
  presenceRoom(node: string): { room: Promise<PresenceRoom>; release: () => void } {
    let entry = this.#presenceRooms.get(node);
    if (!entry) {
      this.#presenceRoomCode ??= this.#loadPresenceRoom();
      entry = { room: this.#presenceRoomCode.then(({ PresenceRoom }) => new PresenceRoom(this.client, node)), users: 0, closing: null };
      this.#presenceRooms.set(node, entry);
    }
    if (entry.closing) {
      clearTimeout(entry.closing);
      entry.closing = null;
    }
    entry.users++;
    const held = entry;
    let released = false;
    return {
      room: held.room,
      release: () => {
        if (released) return;
        released = true;
        held.users--;
        if (held.users > 0 || held.closing) return;
        held.closing = setTimeout(() => {
          held.closing = null;
          if (held.users > 0) return;
          if (this.#presenceRooms.get(node) === held) this.#presenceRooms.delete(node);
          void held.room.then((room) => room.destroy());
        }, 0);
      },
    };
  }

  // Following -------------------------------------------------------------------------------------

  /** What a follow's "open" effect does: set by the overlay, which can navigate. */
  setOpener(opener: ((effect: FollowEffect) => void) | null): void {
    this.#opener = opener;
  }

  startFollowing(target: FollowTarget): void {
    if (target.kind === "person" && target.userId === this.me.userId) return;
    this.dispatchFollow({ type: "follow", target });
  }

  stopFollowing(reason: StopReason = "escape"): void {
    this.dispatchFollow({ type: "stop", reason });
  }

  dispatchFollow(event: FollowEvent): void {
    const { state, effects } = followReducer(this.#follow, event);
    if (state !== this.#follow) {
      this.#follow = state;
      this.#emit();
    }
    for (const effect of effects) this.#opener?.(effect);
  }

  // Store --------------------------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #emit(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  // Active, idle, away ------------------------------------------------------------------------------

  #currentState(): PresenceState {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return "away";
    return this.#now() - this.#lastInput >= IDLE_AFTER_MS ? "idle" : "active";
  }

  #setState(state: PresenceState): void {
    if (state === this.#state) return;
    this.#state = state;
    this.client.setPresence(state, this.#view);
  }

  #armIdle(): void {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    const wait = Math.max(1_000, this.#lastInput + IDLE_AFTER_MS - this.#now());
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null;
      this.#setState(this.#currentState());
      if (this.#state === "active") this.#armIdle();
    }, wait);
  }

  readonly #onInput = () => {
    this.#lastInput = this.#now();
    if (this.#state !== "active") this.#setState(this.#currentState());
    if (!this.#idleTimer) this.#armIdle();
  };

  readonly #onVisibility = () => {
    if (document.visibilityState === "visible") this.#lastInput = this.#now();
    this.#setState(this.#currentState());
    this.#armIdle();
  };

  readonly #onOnline = () => this.client.reconnectNow();
}

// One session per workspace in this tab --------------------------------------------------------------

const sessions = new Map<string, LiveSession>();
const registryListeners = new Set<() => void>();

export function registerLiveSession(session: LiveSession): () => void {
  sessions.set(session.workspaceId, session);
  for (const listener of [...registryListeners]) listener();
  return () => {
    if (sessions.get(session.workspaceId) !== session) return;
    sessions.delete(session.workspaceId);
    for (const listener of [...registryListeners]) listener();
  };
}

export function liveSessionFor(workspaceId: string): LiveSession | null {
  return sessions.get(workspaceId) ?? null;
}

export function subscribeLiveSessions(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => registryListeners.delete(listener);
}
