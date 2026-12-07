import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import type { LiveSocket } from "./live-client";
import {
  CHANNEL_AWARENESS,
  CHANNEL_SYNC,
  decodeFrame,
  DEFAULT_LIMITS,
  encodeFrame,
  LIVE_CLOSE,
  LIVE_PROTOCOL,
  updateFromBase64,
  type ClientMessage,
  type ClientView,
  type LiveAuthor,
  type LiveEditor,
  type PageBody,
  type Person,
  type PresenceState,
  type RoomKind,
  type RoomMessage,
  type ServerMessage,
} from "./protocol";

/*
 * An in-memory live server that speaks the contract's messages (contracts/live.md), for the web
 * app's tests and for trying live editing in development without the storage service's server.
 * It keeps sessions and presence (with the server's color indexes and the cut by access), rooms
 * with their Yjs documents and awareness, seeding, the writer, flushes into versions with their
 * editors, outside writes and merges, and the close codes. Messages go through a microtask, as
 * over a network, so a test awaits them.
 */

/** Who a token belongs to, and what it may do. */
export interface FakeIdentity {
  userId: string;
  name: string;
  workspaceId: string;
  device?: string | null;
  /** A token with an agent (`act`): closed with 4403, agents don't join live in v1. */
  agent?: { id: string; name: string } | null;
  canRead(node: string): boolean;
  canWrite(node: string): boolean;
}

export interface FakeVersion {
  version: number;
  text: string;
  createdBy: LiveAuthor;
  editors: LiveEditor[];
  /** Saved by a room's flush, not written from outside. */
  fromRoom: boolean;
}

/** What the fake server needs of the files: their names, latest versions, saves and outside writes. */
export interface LiveFilesBackend {
  name(node: string): string | null;
  latest(node: string): { version: number; size?: number; text?: string } | null;
  /** Every version, to tell the room's own saves from outside writes; optional. */
  versions?(node: string): ReadonlyArray<{ version: number; fromRoom: boolean }>;
  save(node: string, text: string, base: number, by: LiveAuthor, editors: LiveEditor[], fromRoom: boolean): { version: number } | { conflict: number };
  /** Versions that came from outside a room. */
  onOutside(listener: (node: string, version: { version: number; createdBy: LiveAuthor }, kind: "update" | "restore") => void): () => void;
}

/** Files and their versions, as the storage service keeps them. */
export class FakeFiles implements LiveFilesBackend {
  readonly #files = new Map<string, { name: string; versions: FakeVersion[] }>();
  readonly #listeners = new Set<(node: string, version: FakeVersion, kind: "update" | "restore") => void>();

  create(node: string, name: string, text: string, by: LiveAuthor): FakeVersion {
    const version: FakeVersion = { version: 1, text, createdBy: by, editors: [], fromRoom: false };
    this.#files.set(node, { name, versions: [version] });
    return version;
  }

  name(node: string): string | null {
    return this.#files.get(node)?.name ?? null;
  }

  latest(node: string): FakeVersion | null {
    const file = this.#files.get(node);
    return file ? file.versions[file.versions.length - 1]! : null;
  }

  text(node: string, version: number): string | null {
    return this.#files.get(node)?.versions.find((each) => each.version === version)?.text ?? null;
  }

  versions(node: string): readonly FakeVersion[] {
    return this.#files.get(node)?.versions ?? [];
  }

  /** A save as `PUT /v1/nodes/{id}/content?baseVersion` does: a conflict when the base isn't the latest. */
  save(node: string, text: string, base: number, by: LiveAuthor, editors: LiveEditor[] = [], fromRoom = false): { version: number } | { conflict: number } {
    const file = this.#files.get(node);
    if (!file) return { conflict: 0 };
    const latest = file.versions[file.versions.length - 1]!;
    if (latest.version !== base) return { conflict: latest.version };
    const version: FakeVersion = { version: latest.version + 1, text, createdBy: by, editors, fromRoom };
    file.versions.push(version);
    if (!fromRoom) for (const listener of [...this.#listeners]) listener(node, version, "update");
    return { version: version.version };
  }

  /** A write from outside a room: an agent's `write_file`, a Mac edit, a raw-source save. */
  write(node: string, text: string, by: LiveAuthor): number {
    const latest = this.latest(node);
    const result = this.save(node, text, latest?.version ?? 0, by);
    if ("conflict" in result) throw new Error("no such file");
    return result.version;
  }

  /** Rewind: a new version with an old one's text. */
  restore(node: string, from: number, by: LiveAuthor): number {
    const file = this.#files.get(node);
    const old = file?.versions.find((each) => each.version === from);
    if (!file || !old) throw new Error("no such version");
    const latest = file.versions[file.versions.length - 1]!;
    const version: FakeVersion = { version: latest.version + 1, text: old.text, createdBy: by, editors: [], fromRoom: false };
    file.versions.push(version);
    for (const listener of [...this.#listeners]) listener(node, version, "restore");
    return version.version;
  }

  /** Versions that came from outside a room. */
  onOutside(listener: (node: string, version: FakeVersion, kind: "update" | "restore") => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

export interface FakeLiveServerOptions {
  /** A token's identity, or null for a bad or expired token. */
  authenticate: (token: string) => FakeIdentity | null;
  files: LiveFilesBackend;
  /** Whether a node is a markdown file (`.md`, `.markdown`, `.mdx`). Defaults to its name. */
  isPage?: (node: string) => boolean;
  now?: () => number;
  /** How long a dropped session stays as `reconnecting`. */
  reconnectWindowMs?: number;
  seedTimeoutMs?: number;
  helloTimeoutMs?: number;
  /** Writer choice ignores a session away this long. */
  awayGraceMs?: number;
  /** How often an open socket gets `{ "t": "ping" }`. */
  pingMs?: number;
}

interface ServerSocket {
  client: FakeClientSocket;
  open: boolean;
  ping: ReturnType<typeof setInterval> | null;
}

interface Member {
  joinedAt: number;
  readOnly: boolean;
  /** Awareness client ids this session introduced, with their last clock. */
  clients: Map<number, number>;
}

interface Room {
  node: string;
  kind: RoomKind;
  body: PageBody | null;
  generation: string;
  version: number;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  seeded: boolean;
  seeder: string | null;
  seedTimer: ReturnType<typeof setTimeout> | null;
  /** Sessions waiting to seed, in join order. */
  members: Map<string, Member>;
  writer: string | null;
  /** When each session last sent document changes. */
  lastEdit: Map<string, number>;
  /** People who edited since the last save, most recent first, and the author of the latest edit. */
  editors: LiveEditor[];
  lastAuthor: LiveAuthor | null;
  dirty: boolean;
  pendingOutside: { version: number; kind: "update" | "restore"; by: LiveAuthor } | null;
  unobserve: () => void;
}

interface Session {
  id: string;
  tab: string;
  token: string;
  identity: FakeIdentity;
  app: string;
  state: PresenceState;
  view: ClientView;
  since: string;
  color: number;
  socket: ServerSocket | null;
  /** Set while dropped: the session goes when this passes. */
  reconnectingUntil: number | null;
  dropTimer: ReturnType<typeof setTimeout> | null;
  awaySince: number | null;
  rooms: Set<string>;
}

const PAGE_NAME = /\.(?:md|markdown|mdx)$/i;

/** Hex from the platform's cryptographic random source (browsers and Node have `crypto.getRandomValues`). */
function randomHex(bytes: number): string {
  const values = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(values, (value) => value.toString(16).padStart(2, "0")).join("");
}

const nextId = (prefix: string) => `${prefix}_${randomHex(8)}`;

function uuid(): string {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  const hex = randomHex(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export class FakeLiveServer {
  readonly #authenticate: (token: string) => FakeIdentity | null;
  readonly #files: LiveFilesBackend;
  readonly #isPage: (node: string) => boolean;
  readonly #now: () => number;
  readonly #reconnectWindow: number;
  readonly #seedTimeout: number;
  readonly #helloTimeout: number;
  readonly #awayGrace: number;
  readonly #pingMs: number;
  readonly #failNext = new Map<string, string>();
  readonly #sessions = new Map<string, Session>();
  readonly #rooms = new Map<string, Room>();
  readonly #pending = new Set<ServerSocket>();
  readonly #unsubscribe: () => void;
  #live = true;

  /** Every message the server sent, for tests that check the wire. */
  readonly sent: Array<{ session: string | null; message: ServerMessage }> = [];

  constructor(options: FakeLiveServerOptions) {
    this.#authenticate = options.authenticate;
    this.#files = options.files;
    this.#isPage = options.isPage ?? ((node) => PAGE_NAME.test(options.files.name(node) ?? ""));
    this.#now = options.now ?? (() => Date.now());
    this.#reconnectWindow = options.reconnectWindowMs ?? 30_000;
    this.#seedTimeout = options.seedTimeoutMs ?? 10_000;
    this.#helloTimeout = options.helloTimeoutMs ?? 10_000;
    this.#awayGrace = options.awayGraceMs ?? 10_000;
    this.#pingMs = options.pingMs ?? 25_000;
    this.#unsubscribe = this.#files.onOutside((node, version, kind) => this.#announceOutside(node, version, kind));
  }

  /** `LIVE=off`: new sockets fail before opening. */
  setLive(on: boolean): void {
    this.#live = on;
  }

  get live(): boolean {
    return this.#live;
  }

  /** The next `join` or `flush` from anyone is answered with this error code (`unavailable`), for tests. */
  failNext(message: "join" | "flush", code = "unavailable"): void {
    this.#failNext.set(message, code);
  }

  /** For `LiveClient`'s `createSocket`. */
  readonly createSocket = (url: string, protocols: string[]): LiveSocket => {
    const client = new FakeClientSocket(this, url, protocols);
    const end: ServerSocket = { client, open: false, ping: null };
    client.server = end;
    queueMicrotask(() => this.#accept(end, protocols));
    return client;
  };

  /** The room's document, for tests. */
  roomDoc(node: string): Y.Doc | null {
    return this.#rooms.get(node)?.doc ?? null;
  }

  room(node: string): Readonly<Pick<Room, "generation" | "version" | "writer" | "seeded" | "dirty" | "body">> | null {
    return this.#rooms.get(node) ?? null;
  }

  sessionIds(): string[] {
    return [...this.#sessions.keys()];
  }

  session(id: string): Readonly<Pick<Session, "state" | "view" | "color" | "reconnectingUntil">> | null {
    return this.#sessions.get(id) ?? null;
  }

  /** A restart: every socket closes with 1001. Rooms keep their documents (their snapshots). */
  restart(): void {
    for (const session of this.#sessions.values()) if (session.socket) this.#close(session.socket, LIVE_CLOSE.restarting, "restarting");
  }

  /** Closes one session's socket with a code. */
  closeSession(sessionId: string, code: number, reason = ""): void {
    const session = this.#sessions.get(sessionId);
    if (session?.socket) this.#close(session.socket, code, reason);
  }

  /** Drops a room's document and snapshot, as the sweep does: the next join builds a new generation. */
  forgetRoom(node: string): void {
    const room = this.#rooms.get(node);
    if (!room) return;
    for (const sessionId of room.members.keys()) this.#sessions.get(sessionId)?.rooms.delete(node);
    this.#disposeRoom(room);
  }

  dispose(): void {
    this.#unsubscribe();
    for (const room of [...this.#rooms.values()]) this.#disposeRoom(room);
    for (const session of this.#sessions.values()) {
      if (session.dropTimer) clearTimeout(session.dropTimer);
      if (session.socket?.ping) clearInterval(session.socket.ping);
    }
  }

  // Connections --------------------------------------------------------------------------------

  #accept(end: ServerSocket, protocols: string[]): void {
    if (!this.#live) {
      end.client.deliverClose(1006, "");
      return;
    }
    const token = protocols.find((p) => p.startsWith("bearer."))?.slice("bearer.".length) ?? "";
    end.open = true;
    end.client.deliverOpen();
    const identity = protocols.includes(LIVE_PROTOCOL) ? this.#authenticate(token) : null;
    if (!identity) {
      this.#close(end, LIVE_CLOSE.token, "token");
      return;
    }
    if (identity.agent) {
      this.#close(end, LIVE_CLOSE.forbidden, "agents don't join live");
      return;
    }
    this.#pending.add(end);
    end.client.token = token;
    const timer = setTimeout(() => {
      if (this.#pending.has(end)) this.#close(end, LIVE_CLOSE.badHello, "no hello");
    }, this.#helloTimeout);
    end.client.helloTimer = timer;
  }

  /** A frame from a client. */
  receive(end: ServerSocket, data: string | Uint8Array): void {
    if (!end.open) return;
    if (typeof data !== "string") {
      const session = this.#sessionOf(end);
      if (!session) return;
      const frame = decodeFrame(data);
      if (!frame) return;
      const room = this.#rooms.get(frame.node);
      const member = room?.members.get(session.id);
      if (!room || !member) return;
      if (frame.channel === CHANNEL_SYNC) this.#onSync(room, session, member, frame.payload);
      else if (frame.channel === CHANNEL_AWARENESS) this.#onAwareness(room, session, member, frame.payload);
      return;
    }
    let message: ClientMessage;
    try {
      message = JSON.parse(data) as ClientMessage;
    } catch {
      this.#sendTo(end, null, { t: "error", code: "invalid", message: "Not JSON." });
      return;
    }
    if (this.#pending.has(end)) {
      if (message.t !== "hello" || typeof message.tab !== "string" || message.tab.length < 8 || message.tab.length > 64) {
        this.#close(end, LIVE_CLOSE.badHello, "bad hello");
        return;
      }
      this.#hello(end, message);
      return;
    }
    const session = this.#sessionOf(end);
    if (!session) return;
    switch (message.t) {
      case "view":
        session.state = message.state;
        session.view = { activity: message.view.activity, ...(message.view.node ? { node: message.view.node } : {}) };
        session.since = new Date(this.#now()).toISOString();
        session.awaySince = message.state === "away" ? (session.awaySince ?? this.#now()) : null;
        this.#broadcastPerson(session);
        for (const node of session.rooms) this.#chooseWriter(this.#rooms.get(node)!);
        return;
      case "token":
        this.#token(end, session, message.token);
        return;
      case "join":
        this.#join(session, message);
        return;
      case "leave":
        this.#leave(session, message.node);
        return;
      case "seed":
        this.#seed(session, message);
        return;
      case "flush":
        this.#flush(session, message);
        return;
      case "merged":
        this.#merged(session, message);
        return;
      default:
        // Unknown messages from newer clients are ignored.
        return;
    }
  }

  /** The client closed its socket, or the connection broke. */
  disconnect(end: ServerSocket): void {
    if (!end.open) return;
    end.open = false;
    if (end.ping) clearInterval(end.ping);
    this.#pending.delete(end);
    if (end.client.helloTimer) clearTimeout(end.client.helloTimer);
    const session = this.#sessionOf(end);
    if (session) this.#drop(session);
  }

  #hello(end: ServerSocket, hello: Extract<ClientMessage, { t: "hello" }>): void {
    this.#pending.delete(end);
    if (end.client.helloTimer) clearTimeout(end.client.helloTimer);
    const identity = this.#authenticate(end.client.token)!;
    // The same tab back within the window keeps its session, so faces don't flicker.
    let session = [...this.#sessions.values()].find((each) => each.tab === hello.tab && each.identity.userId === identity.userId && each.socket === null);
    const now = this.#now();
    if (session) {
      if (session.dropTimer) clearTimeout(session.dropTimer);
      session.dropTimer = null;
      session.reconnectingUntil = null;
      session.socket = end;
      session.identity = identity;
      session.token = end.client.token;
    } else {
      session = {
        id: nextId("s"),
        tab: hello.tab,
        token: end.client.token,
        identity,
        app: hello.app,
        state: hello.state,
        view: hello.view,
        since: new Date(now).toISOString(),
        color: this.#colorFor(identity.userId),
        socket: end,
        reconnectingUntil: null,
        dropTimer: null,
        awaySince: null,
        rooms: new Set(),
      };
      this.#sessions.set(session.id, session);
    }
    session.state = hello.state;
    session.view = { activity: hello.view.activity, ...(hello.view.node ? { node: hello.view.node } : {}) };
    end.client.sessionId = session.id;
    // A text ping every 25 s, so the client sees a frame.
    end.ping = setInterval(() => this.#sendTo(end, session.id, { t: "ping" }), this.#pingMs);
    const people = [...this.#sessions.values()].map((each) => this.#personFor(each, identity));
    this.#sendTo(end, session.id, { t: "welcome", session: session.id, people, limits: DEFAULT_LIMITS });
    this.#broadcastPerson(session);
  }

  /** The lowest index no other present person holds; a person keeps theirs while any session is here. */
  #colorFor(userId: string): number {
    const held = new Set<number>();
    for (const session of this.#sessions.values()) {
      if (session.identity.userId === userId) return session.color;
      held.add(session.color);
    }
    for (let index = 0; index < 8; index++) if (!held.has(index)) return index;
    return this.#sessions.size % 8;
  }

  #token(end: ServerSocket, session: Session, token: string): void {
    const identity = this.#authenticate(token);
    if (!identity) {
      this.#close(end, LIVE_CLOSE.token, "token");
      return;
    }
    if (identity.userId !== session.identity.userId || identity.workspaceId !== session.identity.workspaceId) {
      this.#close(end, LIVE_CLOSE.forbidden, "another person or workspace");
      return;
    }
    session.identity = identity;
    session.token = token;
    end.client.token = token;
    // Fewer roots: leave what it can no longer read, and cut its people list again.
    for (const node of [...session.rooms]) {
      if (!identity.canRead(node)) {
        this.#leave(session, node);
        this.#sendTo(end, session.id, { t: "left", node, reason: "forbidden" });
        continue;
      }
      // Write access changed: `room` again, and the writer chosen again.
      const room = this.#rooms.get(node);
      const member = room?.members.get(session.id);
      if (room && member && member.readOnly !== !identity.canWrite(node)) {
        member.readOnly = !identity.canWrite(node);
        this.#sendRoom(room, session.id);
        this.#chooseWriter(room);
      }
    }
    const people = [...this.#sessions.values()].map((each) => this.#personFor(each, identity));
    this.#sendTo(end, session.id, { t: "people", upsert: people });
  }

  #drop(session: Session): void {
    session.socket = null;
    for (const node of [...session.rooms]) this.#leave(session, node);
    session.reconnectingUntil = this.#now() + this.#reconnectWindow;
    session.state = "reconnecting";
    this.#broadcastPerson(session);
    session.dropTimer = setTimeout(() => {
      if (session.socket) return;
      this.#sessions.delete(session.id);
      for (const other of this.#sessions.values()) if (other.socket) this.#sendTo(other.socket, other.id, { t: "people", remove: [session.id] });
    }, this.#reconnectWindow);
  }

  // Presence ------------------------------------------------------------------------------------

  /** A session as one viewer may see it: no node or title on a file they can't list. */
  #personFor(session: Session, viewer: FakeIdentity): Person {
    const node = session.view.node;
    const visible = node && viewer.canRead(node);
    return {
      session: session.id,
      userId: session.identity.userId,
      name: session.identity.name,
      app: session.app,
      device: session.identity.device ?? null,
      state: session.state,
      color: session.color,
      view: visible ? { activity: session.view.activity, node, title: this.#files.name(node) ?? null } : { activity: session.view.activity },
      since: session.since,
    };
  }

  #broadcastPerson(session: Session): void {
    for (const other of this.#sessions.values()) {
      if (!other.socket || other.id === session.id) continue;
      this.#sendTo(other.socket, other.id, { t: "people", upsert: [this.#personFor(session, other.identity)] });
    }
  }

  // Rooms ---------------------------------------------------------------------------------------

  #join(session: Session, join: Extract<ClientMessage, { t: "join" }>): void {
    const end = session.socket!;
    const fail = (code: string, message: string) => this.#sendTo(end, session.id, { t: "error", node: join.node, code, message });
    const injected = this.#failNext.get("join");
    if (injected) {
      this.#failNext.delete("join");
      fail(injected, "Try again.");
      return;
    }
    const latest = this.#files.latest(join.node);
    if (!latest || !session.identity.canRead(join.node)) {
      fail(latest ? "forbidden" : "not_found", "Not found.");
      return;
    }
    if (join.kind === "page" && (!this.#isPage(join.node) || (latest.size ?? latest.text?.length ?? 0) > DEFAULT_LIMITS.pageBytes)) {
      fail("not_page", "Not a page.");
      return;
    }
    if (session.rooms.size >= DEFAULT_LIMITS.roomsPerSession && !session.rooms.has(join.node)) {
      fail("too_many_rooms", "Too many rooms.");
      return;
    }
    // Joining again starts over, as on the server: the session's place and awareness go first.
    if (this.#rooms.get(join.node)?.members.has(session.id)) this.#leave(session, join.node);
    let room = this.#rooms.get(join.node);
    if (room && room.members.size >= DEFAULT_LIMITS.sessionsPerRoom && !room.members.has(session.id)) {
      fail("room_full", "The room is full.");
      return;
    }
    const body = join.kind === "page" ? (join.body ?? "whole") : null;
    if (room && room.kind === "page" && join.kind === "page" && room.body !== body) {
      fail("body_mismatch", "The room holds another body.");
      return;
    }
    if (join.have && room && join.have.generation !== room.generation) {
      fail("wrong_generation", "The room has another document.");
      return;
    }
    if (join.have && !room) {
      fail("wrong_generation", "The room has another document.");
      return;
    }
    if (!room) room = this.#createRoom(join.node, join.kind, body, latest.version);
    const readOnly = !session.identity.canWrite(join.node);
    room.members.set(session.id, { joinedAt: this.#now(), readOnly, clients: new Map() });
    session.rooms.add(join.node);

    // Only a session that can write seeds: a read-only one waits for a writer.
    if (room.kind === "page" && !room.seeded && room.seeder === null && !readOnly) this.#askToSeed(room, session.id);
    // The joiner learns whether it writes from `room`; a writer it replaced hears `writer`.
    const previous = room.writer;
    this.#chooseWriter(room, false);
    if (previous && previous !== room.writer) this.#sendToSession(previous, { t: "writer", node: room.node, writer: false, version: room.version });
    this.#sendRoom(room, session.id);
    if (room.writer === session.id && room.pendingOutside) this.#sendToSession(session.id, { t: "outside", node: room.node, ...room.pendingOutside });
    if (room.kind === "page" && room.seeder !== session.id) this.#sendSyncStep1(room, session);
    // What everyone in the room is doing now.
    const states = [...room.awareness.getStates().keys()].filter((id) => id !== room.awareness.clientID);
    if (states.length > 0) this.#sendFrame(session, CHANNEL_AWARENESS, room.node, awarenessProtocol.encodeAwarenessUpdate(room.awareness, states));
  }

  #createRoom(node: string, kind: RoomKind, body: PageBody | null, version: number): Room {
    const doc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);
    const room: Room = {
      node,
      kind,
      body,
      generation: uuid(),
      version,
      doc,
      awareness,
      seeded: kind === "presence",
      seeder: null,
      seedTimer: null,
      members: new Map(),
      writer: null,
      lastEdit: new Map(),
      editors: [],
      lastAuthor: null,
      dirty: false,
      pendingOutside: null,
      unobserve: () => {},
    };
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      // Send it on to everyone but whoever it came from.
      const encoder = encoding.createEncoder();
      syncProtocol.writeUpdate(encoder, update);
      const payload = encoding.toUint8Array(encoder);
      for (const sessionId of room.members.keys()) {
        if (sessionId === origin || (typeof origin === "object" && origin !== null && (origin as { except?: string }).except === sessionId)) continue;
        const session = this.#sessions.get(sessionId);
        if (session) this.#sendFrame(session, CHANNEL_SYNC, node, payload);
      }
    };
    doc.on("update", onUpdate);
    room.unobserve = () => doc.off("update", onUpdate);
    this.#rooms.set(node, room);
    return room;
  }

  #disposeRoom(room: Room): void {
    if (room.seedTimer) clearTimeout(room.seedTimer);
    room.unobserve();
    room.awareness.destroy();
    room.doc.destroy();
    this.#rooms.delete(room.node);
  }

  #sendRoom(room: Room, sessionId: string): void {
    const session = this.#sessions.get(sessionId);
    const member = room.members.get(sessionId);
    if (!session?.socket || !member) return;
    const message: RoomMessage = {
      t: "room",
      node: room.node,
      kind: room.kind,
      generation: room.kind === "page" ? room.generation : null,
      version: room.kind === "page" ? room.version : (this.#files.latest(room.node)?.version ?? null),
      role: room.seeder === sessionId ? "seed" : "sync",
      seeding: room.kind === "page" && !room.seeded && room.seeder !== sessionId,
      writer: room.writer === sessionId,
      readOnly: member.readOnly,
      body: room.body,
      dirty: room.dirty,
    };
    this.#sendTo(session.socket, session.id, message);
  }

  #sendSyncStep1(room: Room, session: Session): void {
    const encoder = encoding.createEncoder();
    syncProtocol.writeSyncStep1(encoder, room.doc);
    this.#sendFrame(session, CHANNEL_SYNC, room.node, encoding.toUint8Array(encoder));
  }

  #askToSeed(room: Room, sessionId: string): void {
    room.seeder = sessionId;
    if (room.seedTimer) clearTimeout(room.seedTimer);
    room.seedTimer = setTimeout(() => this.#seedLost(room, sessionId), this.#seedTimeout);
  }

  /** The seeder sent nothing in time, or left: the next joiner is asked. */
  #seedLost(room: Room, sessionId: string): void {
    if (room.seeder !== sessionId || room.seeded) return;
    room.seeder = null;
    const next = [...room.members.entries()].filter(([id, member]) => id !== sessionId && !member.readOnly).sort((a, b) => a[1].joinedAt - b[1].joinedAt)[0];
    if (next) this.#askToSeed(room, next[0]);
    // The seeding moved: every page session hears the room's state again.
    this.#tellPage(room);
  }

  /** `room` again for every member: the seed landed, or the seeding moved. */
  #tellPage(room: Room): void {
    for (const memberId of room.members.keys()) this.#sendRoom(room, memberId);
  }

  #seed(session: Session, seed: Extract<ClientMessage, { t: "seed" }>): void {
    const room = this.#rooms.get(seed.node);
    const member = room?.members.get(session.id);
    // Anything from a seeder that lost the job is ignored.
    if (!room || !member || room.seeded || room.seeder !== session.id || member.readOnly) return;
    if (seed.generation !== room.generation) {
      this.#sendTo(session.socket!, session.id, { t: "error", node: room.node, code: "wrong_generation", message: "Another generation." });
      return;
    }
    if (room.seedTimer) clearTimeout(room.seedTimer);
    room.seedTimer = null;
    room.seeded = true;
    room.seeder = null;
    // Not anyone's typing: it never makes the sender an editor.
    Y.applyUpdate(room.doc, updateFromBase64(seed.update), { except: session.id });
    this.#tellPage(room);
  }

  #leave(session: Session, node: string): void {
    const room = this.#rooms.get(node);
    session.rooms.delete(node);
    if (!room) return;
    const member = room.members.get(session.id);
    if (!member) return;
    room.members.delete(session.id);
    room.lastEdit.delete(session.id);
    // Its awareness entries go for everyone.
    if (member.clients.size > 0) {
      awarenessProtocol.removeAwarenessStates(room.awareness, [...member.clients.keys()], "left");
      const update = encodeRemoval(member.clients);
      for (const otherId of room.members.keys()) {
        const other = this.#sessions.get(otherId);
        if (other) this.#sendFrame(other, CHANNEL_AWARENESS, node, update);
      }
    }
    if (room.seeder === session.id) this.#seedLost(room, session.id);
    if (room.writer === session.id) room.writer = null;
    this.#chooseWriter(room);
  }

  /**
   * One session with write that isn't away (or away for under the grace), preferring the one that
   * edited most recently, else the earliest to join. `writer` tells the old and the new one.
   */
  #chooseWriter(room: Room, announce = true): void {
    if (room.kind !== "page") return;
    const now = this.#now();
    const candidates = [...room.members.entries()].filter(([id, member]) => {
      const session = this.#sessions.get(id);
      if (!session?.socket || member.readOnly) return false;
      return session.state !== "away" || (session.awaySince !== null && now - session.awaySince < this.#awayGrace);
    });
    let next: string | null = null;
    if (candidates.length > 0) {
      const edited = candidates.filter(([id]) => room.lastEdit.has(id)).sort((a, b) => room.lastEdit.get(b[0])! - room.lastEdit.get(a[0])!);
      next = (edited[0] ?? candidates.sort((a, b) => a[1].joinedAt - b[1].joinedAt)[0]!)[0];
    }
    // While everyone who could write is away, the room keeps its edits (and its writer) until someone is back.
    if (next === null && room.writer !== null && room.members.has(room.writer)) return;
    if (next === room.writer) return;
    const previous = room.writer;
    room.writer = next;
    if (!announce) return;
    if (previous) this.#sendToSession(previous, { t: "writer", node: room.node, writer: false, version: room.version });
    if (next) {
      this.#sendToSession(next, { t: "writer", node: room.node, writer: true, version: room.version });
      // Outside versions still waiting survive a change of writer.
      if (room.pendingOutside) this.#sendToSession(next, { t: "outside", node: room.node, ...room.pendingOutside });
    }
  }

  #onSync(room: Room, session: Session, member: Member, payload: Uint8Array): void {
    if (room.kind !== "page") return;
    const decoder = decoding.createDecoder(payload);
    const type = decoding.readVarUint(decoder);
    if (type === syncProtocol.messageYjsSyncStep1) {
      const encoder = encoding.createEncoder();
      syncProtocol.readSyncStep1(decoder, encoder, room.doc);
      this.#sendFrame(session, CHANNEL_SYNC, room.node, encoding.toUint8Array(encoder));
      return;
    }
    if (type !== syncProtocol.messageYjsSyncStep2 && type !== syncProtocol.messageYjsUpdate) return;
    // Read-only sessions can load, never change.
    if (member.readOnly || !room.seeded) return;
    const update = decoding.readVarUint8Array(decoder);
    const before = Y.encodeStateVector(room.doc);
    Y.applyUpdate(room.doc, update, session.id);
    const changed = !sameVector(before, Y.encodeStateVector(room.doc));
    if (!changed) return;
    room.lastEdit.set(session.id, this.#now());
    room.dirty = true;
    const author: LiveAuthor = { userId: session.identity.userId, name: session.identity.name, agent: null, device: session.identity.device ?? null };
    room.lastAuthor = author;
    room.editors = [{ userId: author.userId, name: author.name }, ...room.editors.filter((each) => each.userId !== author.userId)];
    this.#chooseWriter(room);
  }

  #onAwareness(room: Room, session: Session, member: Member, payload: Uint8Array): void {
    const decoder = decoding.createDecoder(payload);
    const count = decoding.readVarUint(decoder);
    const kept: Array<{ client: number; clock: number; state: string }> = [];
    for (let i = 0; i < count; i++) {
      const client = decoding.readVarUint(decoder);
      const clock = decoding.readVarUint(decoder);
      const state = decoding.readVarString(decoder);
      // A session may only update the client ids it introduced, at most 4 in a room, each entry at most 16 KiB.
      const owner = [...room.members.entries()].find(([, each]) => each.clients.has(client))?.[0];
      if (owner && owner !== session.id) continue;
      if (!owner && member.clients.size >= 4) continue;
      if (state.length > 16 * 1024) continue;
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(state);
      } catch {
        continue;
      }
      // Each entry's user must be its session's, and its `session`, when it names one, the session itself.
      const entry = parsed as { user?: { userId?: unknown }; session?: unknown } | null;
      if (entry !== null && entry.user?.userId !== session.identity.userId) continue;
      if (entry !== null && entry.session != null && entry.session !== session.id) continue;
      member.clients.set(client, clock);
      kept.push({ client, clock, state });
    }
    if (kept.length === 0) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, kept.length);
    for (const entry of kept) {
      encoding.writeVarUint(encoder, entry.client);
      encoding.writeVarUint(encoder, entry.clock);
      encoding.writeVarString(encoder, entry.state);
    }
    const update = encoding.toUint8Array(encoder);
    awarenessProtocol.applyAwarenessUpdate(room.awareness, update, session.id);
    for (const otherId of room.members.keys()) {
      if (otherId === session.id) continue;
      const other = this.#sessions.get(otherId);
      if (other) this.#sendFrame(other, CHANNEL_AWARENESS, room.node, update);
    }
  }

  #flush(session: Session, flush: Extract<ClientMessage, { t: "flush" }>): void {
    const room = this.#rooms.get(flush.node);
    const member = room?.members.get(session.id);
    const end = session.socket!;
    if (!room || !member || member.readOnly) return;
    if (room.writer !== session.id) {
      this.#sendTo(end, session.id, { t: "error", node: room.node, code: "not_writer", message: "Not the writer." });
      return;
    }
    if (flush.generation !== room.generation) {
      this.#sendTo(end, session.id, { t: "error", node: room.node, code: "wrong_generation", message: "Another generation." });
      return;
    }
    const injected = this.#failNext.get("flush");
    if (injected) {
      this.#failNext.delete("flush");
      this.#sendTo(end, session.id, { t: "error", node: room.node, code: injected, message: "Try again." });
      return;
    }
    const latest = this.#files.latest(room.node);
    // A base older only by the room's own saves is fine; an outside version waiting is a conflict.
    const ownSavesOnly =
      flush.base < room.version &&
      Boolean(this.#files.versions?.(room.node).filter((each) => each.version > flush.base && each.version <= room.version).every((each) => each.fromRoom));
    if ((flush.base !== room.version && !ownSavesOnly) || !latest || latest.version !== room.version) {
      this.#sendTo(end, session.id, { t: "error", node: room.node, code: "conflict", message: "A newer version.", version: room.version });
      return;
    }
    const createdBy = room.lastAuthor ?? { userId: session.identity.userId, name: session.identity.name, agent: null, device: session.identity.device ?? null };
    const editors = room.editors;
    const result = this.#files.save(room.node, flush.text, room.version, createdBy, editors, true);
    if ("conflict" in result) {
      this.#sendTo(end, session.id, { t: "error", node: room.node, code: "conflict", message: "A newer version.", version: room.version });
      return;
    }
    room.version = result.version;
    room.editors = [];
    room.lastAuthor = null;
    room.dirty = false;
    for (const memberId of room.members.keys()) this.#sendToSession(memberId, { t: "saved", node: room.node, version: result.version, by: createdBy, editors });
  }

  #announceOutside(node: string, version: { version: number; createdBy: LiveAuthor }, kind: "update" | "restore"): void {
    const room = this.#rooms.get(node);
    if (!room || room.kind !== "page") return;
    room.pendingOutside = { version: version.version, kind, by: version.createdBy };
    for (const memberId of room.members.keys()) this.#sendToSession(memberId, { t: "outside", node, version: version.version, kind, by: version.createdBy });
  }

  #merged(session: Session, merged: Extract<ClientMessage, { t: "merged" }>): void {
    const room = this.#rooms.get(merged.node);
    const member = room?.members.get(session.id);
    const end = session.socket!;
    if (!room || !member || member.readOnly) return;
    if (room.writer !== session.id) {
      this.#sendTo(end, session.id, { t: "error", node: room.node, code: "not_writer", message: "Not the writer." });
      return;
    }
    if (merged.generation !== room.generation) {
      this.#sendTo(end, session.id, { t: "error", node: room.node, code: "wrong_generation", message: "Another generation." });
      return;
    }
    const update = updateFromBase64(merged.update);
    // Not anyone's typing.
    if (update.length > 0) Y.applyUpdate(room.doc, update, { except: session.id });
    room.version = merged.version;
    if (room.pendingOutside && room.pendingOutside.version <= merged.version) room.pendingOutside = null;
  }

  // Sending -------------------------------------------------------------------------------------

  #sessionOf(end: ServerSocket): Session | null {
    const id = end.client.sessionId;
    const session = id ? this.#sessions.get(id) : undefined;
    return session && session.socket === end ? session : null;
  }

  #sendToSession(sessionId: string, message: ServerMessage): void {
    const session = this.#sessions.get(sessionId);
    if (session?.socket) this.#sendTo(session.socket, session.id, message);
  }

  #sendTo(end: ServerSocket, sessionId: string | null, message: ServerMessage): void {
    if (!end.open) return;
    this.sent.push({ session: sessionId, message });
    end.client.deliverMessage(JSON.stringify(message));
  }

  #sendFrame(session: Session, channel: typeof CHANNEL_SYNC | typeof CHANNEL_AWARENESS, node: string, payload: Uint8Array): void {
    const end = session.socket;
    if (!end?.open) return;
    const frame = encodeFrame(channel, node, payload);
    if (frame) end.client.deliverMessage(frame);
  }

  #close(end: ServerSocket, code: number, reason: string): void {
    if (!end.open) return;
    end.open = false;
    if (end.ping) clearInterval(end.ping);
    this.#pending.delete(end);
    if (end.client.helloTimer) clearTimeout(end.client.helloTimer);
    const session = this.#sessionOf(end);
    end.client.deliverClose(code, reason);
    if (session) this.#drop(session);
  }
}

/** Awareness entries removed: each client's next clock with a null state. */
function encodeRemoval(clients: Map<number, number>): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, clients.size);
  for (const [client, clock] of clients) {
    encoding.writeVarUint(encoder, client);
    encoding.writeVarUint(encoder, clock + 1);
    encoding.writeVarString(encoder, "null");
  }
  return encoding.toUint8Array(encoder);
}

function sameVector(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The client's end of a fake connection: a `LiveSocket` whose frames reach the server through a microtask. */
export class FakeClientSocket implements LiveSocket {
  binaryType = "arraybuffer";
  onopen: LiveSocket["onopen"] = null;
  onmessage: LiveSocket["onmessage"] = null;
  onclose: LiveSocket["onclose"] = null;
  onerror: LiveSocket["onerror"] = null;
  server: ServerSocket | null = null;
  sessionId: string | null = null;
  token = "";
  helloTimer: ReturnType<typeof setTimeout> | null = null;
  closed = false;
  readonly #host: FakeLiveServer;
  readonly url: string;
  readonly protocols: string[];

  constructor(host: FakeLiveServer, url: string, protocols: string[]) {
    this.#host = host;
    this.url = url;
    this.protocols = protocols;
  }

  send(data: string | Uint8Array): void {
    if (this.closed) throw new Error("closed");
    const copy = typeof data === "string" ? data : new Uint8Array(data);
    queueMicrotask(() => {
      if (this.server) this.#host.receive(this.server, copy);
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    queueMicrotask(() => {
      if (this.server) this.#host.disconnect(this.server);
    });
  }

  deliverOpen(): void {
    queueMicrotask(() => {
      if (!this.closed) this.onopen?.({});
    });
  }

  deliverMessage(data: string | Uint8Array): void {
    queueMicrotask(() => {
      if (!this.closed) this.onmessage?.({ data });
    });
  }

  deliverClose(code: number, reason: string): void {
    queueMicrotask(() => {
      if (this.closed) return;
      this.closed = true;
      this.onclose?.({ code, reason });
    });
  }
}
