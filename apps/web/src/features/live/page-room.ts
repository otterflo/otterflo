import { prosemirrorJSONToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import type { Node as PMNode } from "@tiptap/pm/model";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { pageContent, parsePage } from "@/features/files/editor/page/markdown-model";
import { AwarenessChannel } from "@/lib/live/awareness-channel";
import type { JoinRequest, LiveClient, RoomListener } from "@/lib/live/live-client";
import {
  CHANNEL_AWARENESS,
  CHANNEL_SYNC,
  updateToBase64,
  type LiveAuthor,
  type LiveChannel,
  type LiveEditor,
  type PageBody,
  type RoomMessage,
  type RoomServerMessage,
} from "@/lib/live/protocol";
import { applyBlocks } from "./apply-blocks";
import { mergePages } from "./page-merge";
import { contentOf, type PageText } from "./page-text";

/*
 * A page room (contracts/live.md, "Rooms" to "Outside writes"): the page as a Yjs document that
 * everyone in the room edits, in the XML fragment `page` (the collaboration extension's field),
 * with `meta` holding its `generation`, `seededFrom` and `version`.
 *
 * - Seeding: asked to (`role: "seed"`), this tab reads the room's version and builds the document
 *   with the markdown model, then fetches it back from the room, so a seed the server ignored can
 *   never fork the page.
 * - The writer serializes the document 800 ms after edits settle, and at the latest 5 s after the first
 *   of them (at once when the tab hides),
 *   keeping untouched blocks byte for byte, and sends `flush`; nothing when the text is the room's
 *   version's.
 * - An outside version is merged three ways by block into the document as one change, sent as
 *   `merged`, with `meta.version` moved in the same change so every tab knows the room's version.
 * - A rejoin offers the generation it holds; another one means the document went: this tab joins
 *   fresh and keeps its edits that never reached the room as a draft for the conflict bar.
 */

export const PAGE_FIELD = "page";

/** Updates from the server. */
const REMOTE = Symbol("live-remote");
/** The writer's merge of an outside version: never anyone's typing. */
const MERGE = Symbol("live-merge");
/** "Keep mine": the person's own edit. */
const KEEP_MINE = Symbol("live-keep-mine");

/**
 * `joining`: waiting for `room`. `seeding`: building the document. `waiting`: someone else seeds.
 * `syncing`: fetching the document. `ready`: in sync, editable. `offline`: the socket dropped with
 * the document in hand; edits stay here and sync when it's back. `closed`: refused or left.
 */
export type PagePhase = "joining" | "seeding" | "waiting" | "syncing" | "ready" | "offline" | "closed";

export interface PageRoomSnapshot {
  phase: PagePhase;
  /** A join error code or a `left` reason, once closed. */
  closedBy: string | null;
  readOnly: boolean;
  writer: boolean;
  generation: string | null;
  /** The room's version, as far as this tab knows. */
  version: number | null;
  /** This tab's own edits aren't saved yet. */
  unsaved: boolean;
  /** The newest outside write announced. */
  outside: { version: number; kind: "update" | "restore"; by: LiveAuthor } | null;
  /** The room's last save. */
  saved: { version: number; by: LiveAuthor; editors: LiveEditor[] } | null;
  /** This tab's text that the room's new document doesn't have (contracts/live.md, "The document"). */
  draft: { text: string; version: number } | null;
  /** Bumped when the document is replaced: an editor bound to the old one starts again. */
  docKey: number;
}

/** Someone else in the room, from awareness. */
export interface RoomPerson {
  clientId: number;
  userId: string;
  name: string;
  color: string;
  session: string | null;
  typing: boolean;
  /** The Yjs relative position of their caret's head, when they have one. */
  head: unknown;
}

export type PageRoomClient = Pick<LiveClient, "openRoom" | "send" | "sendFrame" | "session">;

export interface PageRoomOptions {
  client: PageRoomClient;
  node: string;
  body: PageBody;
  text: PageText;
  /** A version's whole text. */
  loadText: (version: number) => Promise<string>;
  /** The newest version of the file the app has heard of, to catch an outside write nobody re-announced. */
  latestVersion?: () => number | null;
  /** Edits that never reached the room, when the room goes or the file closes: keep them as a versions draft. */
  onLeftover?: (text: string, baseVersion: number) => void;
  user?: { userId: string; name: string; color: string; session: string | null };
  flushDelayMs?: number;
  /** The longest somebody who writes without a pause waits for a save: Undo and agents work on what is saved. */
  flushAtLatestMs?: number;
  seedBudgetMs?: number;
  syncBatchMs?: number;
  /** How long a new writer waits for re-announced outside writes before asking the tree. */
  writerSettleMs?: number;
  now?: () => number;
}

const SAME_EDIT_MS = 300;

export class PageRoom implements RoomListener {
  readonly node: string;
  readonly body: PageBody;
  readonly #client: PageRoomClient;
  readonly #text: PageText;
  readonly #loadText: (version: number) => Promise<string>;
  readonly #latestVersion: () => number | null;
  readonly #onLeftover: ((text: string, baseVersion: number) => void) | undefined;
  readonly #flushDelay: number;
  readonly #flushAtLatest: number;
  readonly #seedBudget: number;
  readonly #syncBatch: number;
  readonly #writerSettle: number;
  readonly #now: () => number;

  #doc!: Y.Doc;
  #awareness!: awarenessProtocol.Awareness;
  #channel!: AwarenessChannel;
  #user: { userId: string; name: string; color: string; session: string | null } | null;

  #snapshot: PageRoomSnapshot = {
    phase: "joining",
    closedBy: null,
    readOnly: false,
    writer: false,
    generation: null,
    version: null,
    unsaved: false,
    outside: null,
    saved: null,
    draft: null,
    docKey: 0,
  };
  #people: readonly RoomPerson[] = [];
  readonly #listeners = new Set<() => void>();
  readonly #peopleListeners = new Set<() => void>();

  #close: (() => void) | null = null;
  #disposed = false;
  #roomDirty = false;
  #gotStep2 = false;
  #outbox: Uint8Array[] = [];
  #outboxTimer: ReturnType<typeof setTimeout> | null = null;
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  #writerTimer: ReturnType<typeof setTimeout> | null = null;
  #rejoinTimer: ReturnType<typeof setTimeout> | null = null;
  /** `unavailable` answers in a row, for the backoff. */
  #joinRetries = 0;
  #pendingFlush: { base: number; text: string; changes: number } | null = null;
  #flushAgain = false;
  #flushing = false;
  #merging = false;
  #pendingOutside: { version: number; kind: "update" | "restore"; by: LiveAuthor } | null = null;
  #changes = 0;
  /** When the oldest edit came that no save was tried for yet. */
  #waitingSince: number | null = null;
  #lastLocalEdit = 0;
  /** Local edits the room may not have: made offline, or never sent. */
  #unsentLocal = false;
  #savedVersions = new Set<number>();
  readonly #texts = new Map<number, string>();
  readonly #loading = new Map<number, Promise<string>>();
  /** A text to compare once the fresh room says its version (the draft path). */
  #draftCandidate: Promise<string | null> | null = null;
  readonly #onVisibility = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") void this.flushNow();
  };

  constructor(options: PageRoomOptions) {
    this.node = options.node;
    this.body = options.body;
    this.#client = options.client;
    this.#text = options.text;
    this.#loadText = options.loadText;
    this.#latestVersion = options.latestVersion ?? (() => null);
    this.#onLeftover = options.onLeftover;
    this.#flushDelay = options.flushDelayMs ?? 800;
    this.#flushAtLatest = options.flushAtLatestMs ?? 5_000;
    this.#seedBudget = options.seedBudgetMs ?? 8_000;
    this.#syncBatch = options.syncBatchMs ?? 50;
    this.#writerSettle = options.writerSettleMs ?? 2_000;
    this.#now = options.now ?? (() => Date.now());
    this.#user = options.user ?? null;
    this.#makeDoc();
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.#onVisibility);
    this.#close = this.#client.openRoom(this.node, this);
  }

  /** The document the editor binds to. Replaced when the room's generation changes (`docKey`). */
  get doc(): Y.Doc {
    return this.#doc;
  }

  get fragment(): Y.XmlFragment {
    return this.#doc.getXmlFragment(PAGE_FIELD);
  }

  get awareness(): awarenessProtocol.Awareness {
    return this.#awareness;
  }

  getSnapshot = (): PageRoomSnapshot => this.#snapshot;

  /** Whether words written here would be lost with this page: the room may not have them. */
  holdsUnsent(): boolean {
    const { phase, unsaved } = this.#snapshot;
    return phase !== "closed" && (this.#unsentLocal || (unsaved && phase !== "ready"));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Everyone else in the room, one entry per person. */
  getPeople = (): readonly RoomPerson[] => this.#people;

  subscribePeople = (listener: () => void): (() => void) => {
    this.#peopleListeners.add(listener);
    return () => this.#peopleListeners.delete(listener);
  };

  /** Who this tab is, in awareness (the collaboration caret reads `user`). */
  setUser(user: { userId: string; name: string; color: string; session: string | null }): void {
    const previous = this.#user;
    this.#user = user;
    if (previous && previous.userId === user.userId && previous.name === user.name && previous.color === user.color && previous.session === user.session) return;
    this.#awareness.setLocalStateField("user", { userId: user.userId, name: user.name, color: user.color });
    this.#awareness.setLocalStateField("session", user.session);
  }

  /** The document as the markdown model reads it. */
  pageDoc(): PMNode {
    return yXmlFragmentToProseMirrorRootNode(this.fragment, this.#text.kit.schema);
  }

  /** The heading above someone's caret (a Yjs relative position from awareness): "Editing Timeline". */
  sectionOf(head: unknown): string | null {
    if (!head || typeof head !== "object") return null;
    let position: Y.AbsolutePosition | null;
    try {
      position = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(head), this.#doc);
    } catch {
      return null;
    }
    if (!position) return null;
    const blocks = this.fragment.toArray();
    let index = -1;
    if (position.type === this.fragment) index = Math.min(position.index, blocks.length - 1);
    else {
      let type: Y.AbstractType<unknown> | null = position.type;
      while (type && type.parent !== this.fragment) type = type.parent as Y.AbstractType<unknown> | null;
      index = type ? blocks.indexOf(type as Y.XmlElement) : -1;
    }
    for (let i = index; i >= 0; i--) {
      const block = blocks[i];
      if (block instanceof Y.XmlElement && block.nodeName === "heading") return textOf(block).trim() || null;
    }
    return null;
  }

  // The live client -----------------------------------------------------------------------------

  joinRequest(): JoinRequest {
    const generation = this.#seededGeneration();
    return { kind: "page", body: this.body, ...(generation ? { have: { generation } } : {}) };
  }

  onMessage(message: RoomServerMessage): void {
    if (this.#disposed) return;
    switch (message.t) {
      case "room":
        this.#onRoom(message);
        return;
      case "writer":
        // The room's version comes with it: the base of the writer's next flush.
        if (typeof message.version === "number") this.#update({ version: message.version });
        this.#setWriter(message.writer);
        return;
      case "outside":
        this.#onOutside(message);
        return;
      case "saved":
        this.#onSaved(message);
        return;
      case "left":
        this.#onClosed(message.reason, true);
        return;
      case "error":
        this.#onError(message.code, message.version);
        return;
    }
  }

  onFrame(channel: LiveChannel, payload: Uint8Array): void {
    if (this.#disposed) return;
    if (channel === CHANNEL_AWARENESS) {
      this.#channel.receive(payload);
      return;
    }
    if (channel !== CHANNEL_SYNC || this.#snapshot.phase === "closed" || this.#snapshot.phase === "joining") return;
    const decoder = decoding.createDecoder(payload);
    const encoder = encoding.createEncoder();
    let type: number;
    try {
      type = syncProtocol.readSyncMessage(decoder, encoder, this.#doc, REMOTE);
    } catch {
      return;
    }
    // The room's step 1: answer with what it lacks (edits made offline included).
    if (encoding.length(encoder) > 1 && !this.#snapshot.readOnly) this.#client.sendFrame(CHANNEL_SYNC, this.node, encoding.toUint8Array(encoder));
    if (type === syncProtocol.messageYjsSyncStep2) this.#gotStep2 = true;
    this.#checkReady();
  }

  onDisconnect(): void {
    if (this.#disposed) return;
    this.#channel.disconnected();
    this.#pendingFlush = null;
    // Edits not sent yet wait in the outbox for the room to be back.
    this.#clearTimer("outbox");
    const phase = this.#snapshot.phase;
    if (phase === "closed") return;
    this.#update({ phase: phase === "ready" || phase === "offline" ? "offline" : "joining", writer: false });
  }

  // Saving -----------------------------------------------------------------------------------------

  /** Saves now if this tab is the writer and the page changed: ⌘S, the tab hiding, the page closing. */
  async flushNow(): Promise<void> {
    this.#clearTimer("flush");
    this.#waitingSince = null;
    const snapshot = this.#snapshot;
    if (!snapshot.writer || snapshot.readOnly || snapshot.phase !== "ready" || snapshot.version === null || !snapshot.generation) return;
    if (this.#pendingFlush || this.#merging || this.#flushing) {
      this.#flushAgain = true;
      return;
    }
    this.#flushing = true;
    try {
      const base = snapshot.version;
      const generation = snapshot.generation;
      let baseText: string;
      try {
        baseText = await this.#versionText(base);
      } catch {
        this.#scheduleFlush(this.#flushDelay * 4);
        return;
      }
      const now = this.#snapshot;
      if (this.#disposed || now.version !== base || now.generation !== generation || !now.writer || now.phase !== "ready" || this.#merging) {
        this.#scheduleFlush();
        return;
      }
      const text = this.#text.fileText(this.pageDoc(), baseText, this.body);
      this.#roomDirty = false;
      if (text === baseText) {
        // Nothing to save: the room's version already says it.
        this.#settleUnsaved();
        return;
      }
      this.#pendingFlush = { base, text, changes: this.#changes };
      if (!this.#client.send({ t: "flush", node: this.node, generation, base, text })) this.#pendingFlush = null;
    } finally {
      this.#flushing = false;
      if (this.#flushAgain && !this.#pendingFlush) {
        this.#flushAgain = false;
        this.#scheduleFlush();
      }
    }
  }

  /** "Keep mine": the kept text goes into the live page as this person's own edit. */
  keepDraft(): void {
    const draft = this.#snapshot.draft;
    if (!draft || this.#snapshot.phase !== "ready" || this.#snapshot.readOnly) return;
    this.#applyContent(contentOf(draft.text, this.body), KEEP_MINE, null);
    this.#update({ draft: null });
  }

  /** "Show theirs": the kept text goes. */
  dropDraft(): void {
    if (this.#snapshot.draft) this.#update({ draft: null });
  }

  /**
   * Leaves the room. Edits that never reached it are handed to `onLeftover`, and so is what the room had but
   * no version has yet when the page is `gone`: deleted, and the room with it.
   */
  dispose({ gone = false }: { gone?: boolean } = {}): void {
    if (this.#disposed) return;
    // The last keystrokes go out now, not 50 ms later.
    this.#clearTimer("outbox");
    this.#sendOutbox();
    this.#offerLeftover(gone);
    this.#disposed = true;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.#onVisibility);
    // The writer saves what's left before going.
    if (this.#snapshot.writer && this.#snapshot.phase === "ready") void this.#flushOnLeave();
    this.#close?.();
    this.#close = null;
    for (const key of ["outbox", "flush", "writer", "rejoin"] as const) this.#clearTimer(key);
    this.#channel.destroy();
    this.#awareness.destroy();
    // The document isn't destroyed: an editor bound to it lets go of it a moment later.
    this.#listeners.clear();
    this.#peopleListeners.clear();
  }

  // Internals -------------------------------------------------------------------------------------

  #makeDoc(): void {
    this.#doc = new Y.Doc();
    this.#awareness = new awarenessProtocol.Awareness(this.#doc);
    this.#channel = new AwarenessChannel(this.#awareness, (payload) => this.#client.sendFrame(CHANNEL_AWARENESS, this.node, payload));
    if (this.#user) {
      this.#awareness.setLocalStateField("user", { userId: this.#user.userId, name: this.#user.name, color: this.#user.color });
      this.#awareness.setLocalStateField("session", this.#user.session);
    }
    this.#awareness.on("change", this.#onAwarenessChange);
    const doc = this.#doc;
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (doc !== this.#doc) return;
      this.#onDocUpdate(update, origin);
    });
    doc.getMap("meta").observe(() => {
      if (doc !== this.#doc) return;
      const version = doc.getMap("meta").get("version");
      if (typeof version === "number" && (this.#snapshot.version === null || version > this.#snapshot.version)) this.#update({ version });
      this.#checkReady();
    });
  }

  #onAwarenessChange = () => {
    const own = this.#awareness.clientID;
    const byUser = new Map<string, RoomPerson>();
    for (const [clientId, state] of this.#awareness.getStates()) {
      if (clientId === own || !state) continue;
      const user = state.user as { userId?: unknown; name?: unknown; color?: unknown } | undefined;
      if (!user || typeof user.userId !== "string") continue;
      const person: RoomPerson = {
        clientId,
        userId: user.userId,
        name: typeof user.name === "string" ? user.name : "",
        color: typeof user.color === "string" ? user.color : "#6B6B74",
        session: typeof state.session === "string" ? state.session : null,
        typing: state.typing === true,
        head: (state.cursor as { head?: unknown } | undefined)?.head ?? null,
      };
      const existing = byUser.get(person.userId);
      if (!existing || (person.typing && !existing.typing)) byUser.set(person.userId, person);
    }
    const next = [...byUser.values()];
    const previous = this.#people;
    if (next.length === previous.length && next.every((each, index) => samePerson(each, previous[index]!))) return;
    this.#people = next;
    for (const listener of [...this.#peopleListeners]) listener();
  };

  #seededGeneration(): string | null {
    const generation = this.#doc.getMap("meta").get("generation");
    return typeof generation === "string" ? generation : null;
  }

  /**
   * `room` is the room's whole current state, each time it comes: after a join, and again when
   * the seed lands, the seeding moves to someone else, or this session's write access changes.
   */
  #onRoom(message: RoomMessage): void {
    if (message.kind !== "page" || message.generation === null || message.version === null) {
      this.#onClosed("not_page", false);
      return;
    }
    const { generation, version } = message;
    const held = this.#seededGeneration();
    if (held && held !== generation) {
      // The room built another document while this tab held one: start over, as for `wrong_generation`.
      this.#restartFresh();
      return;
    }
    const phase = this.#snapshot.phase;
    const afterJoin = phase === "joining" || phase === "offline";
    if (afterJoin) {
      this.#gotStep2 = false;
      this.#joinRetries = 0;
    }
    this.#roomDirty = message.dirty;
    this.#update({ generation, version, readOnly: message.readOnly, closedBy: null });
    if (afterJoin) {
      // The session this socket has now (a reconnect after 30 s is a new one): entries naming another are dropped.
      this.#channel.setSession(this.#client.session);
      this.#channel.connected();
    }
    if (message.role === "seed") {
      // Asked to seed (once per job: a repeated `room` doesn't start a second build).
      if (phase !== "seeding") {
        this.#update({ phase: "seeding" });
        void this.#seed(version, generation);
      }
    } else if (phase !== "ready") {
      // Fetching the document, or waiting for its seed (which may have moved away from this tab).
      this.#update({ phase: held ? (phase === "offline" ? "offline" : "syncing") : message.seeding ? "waiting" : "syncing" });
      this.#sendStep1();
      this.#checkReady();
    }
    this.#setWriter(message.writer);
  }

  async #seed(version: number, generation: string): Promise<void> {
    const started = this.#now();
    let text: string;
    try {
      text = await this.#versionText(version);
    } catch {
      // The job goes to the next joiner after the server's 10 s.
      return;
    }
    // Too late: the server has given the job away, and a seed now would fork the page.
    if (this.#disposed || this.#snapshot.generation !== generation || this.#snapshot.phase !== "seeding" || this.#now() - started > this.#seedBudget) return;
    const temp = new Y.Doc();
    temp.transact(() => {
      prosemirrorJSONToYXmlFragment(this.#text.kit.schema, pageContent(parsePage(contentOf(text, this.body), this.#text.kit)), temp.getXmlFragment(PAGE_FIELD));
      const meta = temp.getMap("meta");
      meta.set("generation", generation);
      meta.set("seededFrom", version);
      meta.set("version", version);
    });
    const update = Y.encodeStateAsUpdate(temp);
    temp.destroy();
    if (!this.#client.send({ t: "seed", node: this.node, generation, update: updateToBase64(update) })) return;
    this.#update({ phase: "syncing" });
    // The seeded document comes back from the room, like anyone's.
    this.#sendStep1();
  }

  #sendStep1(): void {
    const encoder = encoding.createEncoder();
    syncProtocol.writeSyncStep1(encoder, this.#doc);
    this.#client.sendFrame(CHANNEL_SYNC, this.node, encoding.toUint8Array(encoder));
  }

  #checkReady(): void {
    const { phase, generation } = this.#snapshot;
    if (phase !== "syncing" && phase !== "waiting" && phase !== "offline" && phase !== "seeding") return;
    if (!generation || this.#seededGeneration() !== generation) return;
    if (phase === "offline" && !this.#gotStep2) return;
    this.#update({ phase: "ready" });
    // Edits made while the room was away go now (the sync's answer may have carried them already: Yjs keeps one of each).
    if (this.#outbox.length > 0) this.#armOutbox();
    void this.#afterReady();
  }

  async #afterReady(): Promise<void> {
    const candidate = this.#draftCandidate;
    this.#draftCandidate = null;
    if (candidate) {
      const text = await candidate.catch(() => null);
      const version = this.#snapshot.version;
      if (text !== null && version !== null) {
        const roomText = await this.#versionText(version).catch(() => null);
        if (roomText !== null && roomText !== text && !this.#disposed) this.#update({ draft: { text, version } });
      }
    }
    if (this.#snapshot.writer) this.#onWriter();
  }

  #setWriter(writer: boolean): void {
    const was = this.#snapshot.writer;
    this.#update({ writer });
    if (writer && !was && this.#snapshot.phase === "ready") this.#onWriter();
    if (!writer) {
      this.#clearTimer("flush");
      this.#clearTimer("writer");
    }
  }

  /** Just became the writer: a dirty room saves at once, waiting outside writes merge. */
  #onWriter(): void {
    if (this.#roomDirty) this.#scheduleFlush(0);
    else if (this.#changes > 0 && this.#snapshot.unsaved) this.#scheduleFlush();
    if (this.#pendingOutside) void this.#merge();
    this.#clearTimer("writer");
    this.#writerTimer = setTimeout(() => {
      this.#writerTimer = null;
      this.#checkTreeForOutside();
    }, this.#writerSettle);
  }

  /** A newer version the room never saved and nobody announced: merge it as an outside write. */
  #checkTreeForOutside(): void {
    const { writer, phase, version } = this.#snapshot;
    if (!writer || phase !== "ready" || version === null || this.#merging || this.#pendingFlush) return;
    const latest = this.#latestVersion();
    if (latest === null || latest <= version || this.#savedVersions.has(latest)) return;
    if (!this.#pendingOutside || this.#pendingOutside.version < latest) {
      this.#pendingOutside = { version: latest, kind: "update", by: { userId: "", name: "", agent: null } };
    }
    void this.#merge();
  }

  #onDocUpdate(update: Uint8Array, origin: unknown): void {
    this.#changes++;
    if (origin !== REMOTE && origin !== MERGE) {
      // This tab's own edit: typing, or "Keep mine".
      this.#lastLocalEdit = this.#now();
      if (!this.#snapshot.unsaved) this.#update({ unsaved: true });
      if (this.#snapshot.readOnly) return;
      this.#outbox.push(update);
      this.#unsentLocal = true;
      if (this.#snapshot.phase === "ready") this.#armOutbox();
    }
    if (!this.#snapshot.writer) return;
    this.#waitingSince ??= this.#now();
    this.#scheduleFlush(Math.max(0, Math.min(this.#flushDelay, this.#waitingSince + this.#flushAtLatest - this.#now())));
  }

  /** Local updates go out together, at most every 50 ms (the server allows 60 sync frames a second). */
  #armOutbox(): void {
    if (this.#outboxTimer) return;
    this.#outboxTimer = setTimeout(() => {
      this.#outboxTimer = null;
      this.#sendOutbox();
    }, this.#syncBatch);
  }

  #sendOutbox(): void {
    const updates = this.#outbox;
    if (updates.length === 0 || this.#snapshot.phase !== "ready" || this.#snapshot.readOnly) return;
    const encoder = encoding.createEncoder();
    syncProtocol.writeUpdate(encoder, updates.length === 1 ? updates[0]! : Y.mergeUpdates(updates));
    if (!this.#client.sendFrame(CHANNEL_SYNC, this.node, encoding.toUint8Array(encoder))) return;
    this.#outbox = [];
    this.#unsentLocal = false;
  }

  #scheduleFlush(delay = this.#flushDelay): void {
    const { writer, readOnly } = this.#snapshot;
    if (!writer || readOnly || this.#disposed) return;
    this.#clearTimer("flush");
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = null;
      void this.flushNow();
    }, delay);
  }

  #onSaved(message: Extract<RoomServerMessage, { t: "saved" }>): void {
    const pending = this.#pendingFlush;
    this.#pendingFlush = null;
    this.#savedVersions.add(message.version);
    if (pending && message.version > pending.base) this.#texts.set(message.version, pending.text);
    const version = this.#snapshot.version === null ? message.version : Math.max(this.#snapshot.version, message.version);
    this.#update({ version, saved: { version: message.version, by: message.by, editors: message.editors } });
    this.#roomDirty = false;
    this.#joinRetries = 0;
    this.#settleUnsaved();
    if (this.#pendingOutside && this.#pendingOutside.version > version) {
      void this.#merge();
      return;
    }
    if (this.#flushAgain || (pending && pending.changes !== this.#changes)) {
      this.#flushAgain = false;
      this.#scheduleFlush();
    }
  }

  /** This tab's edits count as saved once a save lands after them. */
  #settleUnsaved(): void {
    if (this.#snapshot.unsaved && this.#now() - this.#lastLocalEdit >= SAME_EDIT_MS) this.#update({ unsaved: false });
  }

  #onOutside(message: Extract<RoomServerMessage, { t: "outside" }>): void {
    const version = this.#snapshot.version;
    this.#update({ outside: { version: message.version, kind: message.kind, by: message.by } });
    if (version !== null && message.version <= version) return;
    if (!this.#pendingOutside || this.#pendingOutside.version < message.version) {
      this.#pendingOutside = { version: message.version, kind: message.kind, by: message.by };
    }
    if (this.#snapshot.writer) void this.#merge();
  }

  /**
   * Only the newest outside version is merged, from the room's version straight to it. The merge
   * goes into the document as one change, with `meta.version`, and out as `merged`.
   */
  async #merge(): Promise<void> {
    if (this.#merging) return;
    this.#merging = true;
    try {
      for (;;) {
        const outside = this.#pendingOutside;
        const { writer, readOnly, phase, version, generation } = this.#snapshot;
        if (!outside || !writer || readOnly || phase !== "ready" || version === null || !generation || this.#disposed) return;
        if (outside.version <= version) {
          this.#pendingOutside = null;
          return;
        }
        // A save on its way: its `saved` or `conflict` brings the merge back.
        if (this.#pendingFlush) return;
        const [baseText, theirsText] = await Promise.all([this.#versionText(version), this.#versionText(outside.version)]);
        const now = this.#snapshot;
        if (this.#disposed || now.version !== version || now.generation !== generation || !now.writer || now.phase !== "ready" || this.#pendingFlush) continue;
        const kit = this.#text.kit;
        const baseContent = contentOf(baseText, this.body);
        const ours = this.#text.serialize(this.pageDoc(), baseContent);
        const merged = mergePages(baseContent, contentOf(theirsText, this.body), ours, kit);
        // Local edits still waiting go first: the merge may build on them, and the room refuses an
        // update that depends on changes it doesn't have.
        this.#clearTimer("outbox");
        this.#sendOutbox();
        const update = this.#applyContent(merged, MERGE, outside.version);
        if (!this.#client.send({ t: "merged", node: this.node, generation, version: outside.version, update: updateToBase64(update) })) return;
        this.#update({ version: outside.version });
        if (this.#pendingOutside?.version === outside.version) this.#pendingOutside = null;
        // The room's own edits on top of theirs still need saving.
        if (this.#text.fileText(this.pageDoc(), theirsText, this.body) !== theirsText) this.#scheduleFlush(0);
      }
    } catch {
      // A version that wouldn't load: try again with the next save or outside write.
    } finally {
      this.#merging = false;
    }
  }

  /**
   * Puts a content into the document, touching only the blocks that differ (./apply-blocks.ts),
   * so people typing elsewhere keep their carets. Returns the update it made.
   */
  #applyContent(content: string, origin: symbol, version: number | null): Uint8Array {
    const target = this.#text.docOf(content);
    const doc = this.#doc;
    let captured: Uint8Array | null = null;
    const capture = (update: Uint8Array, from: unknown) => {
      if (from === origin) captured = captured ? Y.mergeUpdates([captured, update]) : update;
    };
    doc.on("update", capture);
    try {
      doc.transact(() => {
        if (!applyBlocks(doc, this.fragment, target, this.#text.kit.schema)) updateYFragment(doc, this.fragment, target, { mapping: new Map(), isOMark: new Map() });
        if (version !== null) doc.getMap("meta").set("version", version);
      }, origin);
    } finally {
      doc.off("update", capture);
    }
    return captured ?? new Uint8Array(0);
  }

  #onError(code: string, version: number | undefined): void {
    switch (code) {
      case "unavailable":
        this.#onUnavailable();
        return;
      case "wrong_generation":
        this.#restartFresh();
        return;
      case "not_writer":
        this.#pendingFlush = null;
        this.#setWriter(false);
        return;
      case "conflict": {
        this.#pendingFlush = null;
        const known = this.#snapshot.version;
        const moved = typeof version === "number" && (known === null || version > known);
        if (moved) this.#update({ version });
        // The writer waits for the outside write and merges first.
        if (this.#pendingOutside && this.#pendingOutside.version > (this.#snapshot.version ?? 0)) void this.#merge();
        else if (moved) this.#scheduleFlush(0);
        else {
          this.#clearTimer("writer");
          this.#writerTimer = setTimeout(() => {
            this.#writerTimer = null;
            this.#checkTreeForOutside();
          }, 1_000);
        }
        return;
      }
      case "rate_limited":
      case "invalid":
        return;
      default:
        // Refused: not_found, forbidden, not_page, room_full, too_many_rooms, body_mismatch, too_large.
        this.#onClosed(code, false);
    }
  }

  /**
   * The server couldn't reach its database or storage, or the workspace was busy: whatever was
   * asked goes again shortly (a join, a save or a merge), backing off to 30 s.
   */
  #onUnavailable(): void {
    const wait = Math.min(30_000, 2_000 * 2 ** this.#joinRetries);
    this.#joinRetries++;
    if (this.#pendingFlush) {
      this.#pendingFlush = null;
      this.#scheduleFlush(wait);
      return;
    }
    if (this.#snapshot.phase === "joining") {
      this.#clearTimer("rejoin");
      this.#rejoinTimer = setTimeout(() => {
        this.#rejoinTimer = null;
        if (!this.#disposed && this.#snapshot.phase === "joining") this.#client.send({ t: "join", node: this.node, ...this.joinRequest() });
      }, wait);
      return;
    }
    if (this.#pendingOutside && this.#snapshot.writer) {
      this.#clearTimer("writer");
      this.#writerTimer = setTimeout(() => {
        this.#writerTimer = null;
        void this.#merge();
      }, wait);
    }
  }

  /** The room went (`left`) or refused this tab: back to versions. */
  #onClosed(reason: string, left: boolean): void {
    if (this.#snapshot.phase === "closed") return;
    // A page that outgrew live editing, or a room that closed under it, keeps what this tab has.
    if (left && (reason === "too_large" || reason === "closed")) this.#offerLeftover(true);
    this.#channel.disconnected();
    this.#pendingFlush = null;
    for (const key of ["outbox", "flush", "writer", "rejoin"] as const) this.#clearTimer(key);
    this.#update({ phase: "closed", closedBy: reason, writer: false });
  }

  /** The room has another document: throw this one away and join fresh, keeping unsent edits as a draft. */
  #restartFresh(): void {
    const hadLocal = this.#unsentLocal;
    const version = this.#snapshot.version;
    const old = this.#seededGeneration() && hadLocal ? this.pageDoc() : null;
    this.#draftCandidate =
      old && version !== null ? this.#versionText(version).then((baseText) => this.#text.fileText(old, baseText, this.body)) : null;
    this.#draftCandidate?.catch(() => null);
    this.#channel.destroy();
    this.#awareness.off("change", this.#onAwarenessChange);
    this.#awareness.destroy();
    // The old document goes with the editor bound to it (a new `docKey` makes a new one).
    this.#unsentLocal = false;
    this.#pendingFlush = null;
    this.#outbox = [];
    this.#changes = 0;
    this.#makeDoc();
    this.#people = [];
    for (const listener of [...this.#peopleListeners]) listener();
    this.#update({ phase: "joining", generation: null, writer: false, docKey: this.#snapshot.docKey + 1 });
    this.#client.send({ t: "join", node: this.node, ...this.joinRequest() });
  }

  /** Edits the room never got go to `onLeftover`, as text against the room's version. */
  #offerLeftover(always = false): void {
    if (!this.#onLeftover || !this.#seededGeneration()) return;
    if (!always && !this.#unsentLocal) return;
    if (!this.#snapshot.unsaved && !this.#unsentLocal) return;
    const version = this.#snapshot.version;
    if (version === null) return;
    const doc = this.pageDoc();
    const onLeftover = this.#onLeftover;
    void this.#versionText(version)
      .then((baseText) => {
        const text = this.#text.fileText(doc, baseText, this.body);
        if (text !== baseText) onLeftover(text, version);
      })
      .catch(() => {});
  }

  async #flushOnLeave(): Promise<void> {
    const { version, generation } = this.#snapshot;
    if (version === null || !generation || this.#pendingFlush) return;
    const doc = this.pageDoc();
    const baseText = this.#texts.get(version);
    if (baseText === undefined) return;
    const text = this.#text.fileText(doc, baseText, this.body);
    if (text !== baseText) this.#client.send({ t: "flush", node: this.node, generation, base: version, text });
  }

  #versionText(version: number): Promise<string> {
    const cached = this.#texts.get(version);
    if (cached !== undefined) return Promise.resolve(cached);
    let loading = this.#loading.get(version);
    if (!loading) {
      loading = this.#loadText(version).then(
        (text) => {
          this.#texts.set(version, text);
          this.#loading.delete(version);
          return text;
        },
        (error: unknown) => {
          this.#loading.delete(version);
          throw error;
        },
      );
      this.#loading.set(version, loading);
    }
    return loading;
  }

  #clearTimer(key: "outbox" | "flush" | "writer" | "rejoin"): void {
    if (key === "rejoin" && this.#rejoinTimer) {
      clearTimeout(this.#rejoinTimer);
      this.#rejoinTimer = null;
    }
    if (key === "outbox" && this.#outboxTimer) {
      clearTimeout(this.#outboxTimer);
      this.#outboxTimer = null;
    }
    if (key === "flush" && this.#flushTimer) {
      clearTimeout(this.#flushTimer);
      this.#flushTimer = null;
    }
    if (key === "writer" && this.#writerTimer) {
      clearTimeout(this.#writerTimer);
      this.#writerTimer = null;
    }
  }

  #update(patch: Partial<PageRoomSnapshot>): void {
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof PageRoomSnapshot>) {
      if (this.#snapshot[key] !== patch[key]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of [...this.#listeners]) listener();
  }
}

/** An element's plain text. */
function textOf(element: Y.XmlElement | Y.XmlText): string {
  if (element instanceof Y.XmlText) {
    return (element.toDelta() as Array<{ insert?: unknown }>).map((op) => (typeof op.insert === "string" ? op.insert : "")).join("");
  }
  return element
    .toArray()
    .map((child) => (child instanceof Y.XmlElement || child instanceof Y.XmlText ? textOf(child) : ""))
    .join("");
}

function samePerson(a: RoomPerson, b: RoomPerson): boolean {
  return a.clientId === b.clientId && a.userId === b.userId && a.name === b.name && a.color === b.color && a.typing === b.typing && a.session === b.session;
}
