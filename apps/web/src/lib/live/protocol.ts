import { fromBase64, toBase64 } from "lib0/buffer";

/*
 * The live socket's messages (contracts/live.md): JSON text frames with a `t` field, and binary
 * frames that carry Yjs for one room, `[channel: 1 byte][node: 16 bytes, the file's UUID][payload]`.
 * Channel 0 is a `y-protocols/sync` message (page rooms only), channel 1 a `y-protocols/awareness`
 * update (any room). Unknown `t` values are ignored, so a newer server can add messages.
 */

/** The subprotocol the socket speaks; the token rides along as a second one, `bearer.<token>`. */
export const LIVE_PROTOCOL = "otterflo.live";

export const CHANNEL_SYNC = 0;
export const CHANNEL_AWARENESS = 1;
export type LiveChannel = typeof CHANNEL_SYNC | typeof CHANNEL_AWARENESS;

/** Close codes (contracts/live.md, "Connecting"). */
export const LIVE_CLOSE = {
  restarting: 1001,
  overloaded: 1013,
  badHello: 4400,
  token: 4401,
  forbidden: 4403,
  elsewhere: 4409,
  tooMany: 4429,
} as const;

/** `active` (input in the last minute, tab visible), `idle`, `away` (tab hidden); `reconnecting` is the server's. */
export type PresenceState = "active" | "idle" | "away" | "reconnecting";

/** What a client says about itself: the shell activity's id and the file open in it. */
export interface ClientView {
  activity: string;
  node?: string | null;
}

/** What the server says about a session: the client's view plus the node's name, cut to what the viewer may see. */
export interface PersonView extends ClientView {
  title?: string | null;
}

export interface Person {
  session: string;
  userId: string;
  name: string;
  app: string;
  device: string | null;
  state: PresenceState;
  /** 0 to 7, handed out by the server per workspace (contracts/live.md, "Colors"). */
  color: number;
  view: PersonView;
  since: string;
}

export interface LiveLimits {
  roomsPerSession: number;
  sessionsPerRoom: number;
  frameBytes: number;
  pageBytes: number;
  stateBytes: number;
  peopleListed: number;
}

export const DEFAULT_LIMITS: LiveLimits = {
  roomsPerSession: 20,
  sessionsPerRoom: 50,
  frameBytes: 4 * 1024 * 1024,
  pageBytes: 2 * 1024 * 1024,
  stateBytes: 8 * 1024 * 1024,
  peopleListed: 500,
};

export type RoomKind = "presence" | "page";
/** A page room holds the whole file, or a task file's description (the text after its front matter). */
export type PageBody = "whole" | "description";

export interface LiveAuthor {
  userId: string;
  name: string;
  agent?: { id: string; name: string } | null;
  runId?: string | null;
  device?: string | null;
}

export interface LiveEditor {
  userId: string;
  name: string;
}

export type LeftReason = "forbidden" | "deleted" | "too_large" | "closed";

export type LiveErrorCode =
  /** The database or object storage couldn't be reached, or the workspace was busy: try again later. */
  | "unavailable"
  | "invalid"
  | "forbidden"
  | "not_found"
  | "not_page"
  | "room_full"
  | "too_many_rooms"
  | "body_mismatch"
  | "wrong_generation"
  | "not_writer"
  | "conflict"
  | "rate_limited"
  | "too_large";

export type ClientMessage =
  | { t: "hello"; tab: string; app: "web" | "desktop"; state: PresenceState; view: ClientView }
  | { t: "view"; state: PresenceState; view: ClientView }
  | { t: "token"; token: string }
  | { t: "join"; node: string; kind: RoomKind; body?: PageBody; have?: { generation: string } }
  | { t: "leave"; node: string }
  | { t: "seed"; node: string; generation: string; update: string }
  | { t: "flush"; node: string; generation: string; base: number; text: string }
  | { t: "merged"; node: string; generation: string; version: number; update: string };

/**
 * Where a room stands for this session. Sent after `join`, and again whenever that changes: the
 * seed landed, the seeding moved to someone else, or the session's write access changed. Each one
 * is the room's whole current state.
 */
export interface RoomMessage {
  t: "room";
  node: string;
  kind: RoomKind;
  /** The page's document generation; null for presence rooms. */
  generation: string | null;
  /** The room's version; null when a presence room doesn't know one. */
  version: number | null;
  role: "seed" | "sync";
  seeding: boolean;
  writer: boolean;
  readOnly: boolean;
  body: PageBody | null;
  dirty: boolean;
}

export type ServerMessage =
  | { t: "welcome"; session: string; people: Person[]; limits: LiveLimits }
  | { t: "people"; upsert?: Person[]; remove?: string[] }
  | RoomMessage
  /** `version`: the room's version, the `base` of the writer's next flush. */
  | { t: "writer"; node: string; writer: boolean; version?: number }
  | { t: "outside"; node: string; version: number; kind: "update" | "restore"; by: LiveAuthor }
  | { t: "saved"; node: string; version: number; by: LiveAuthor; editors: LiveEditor[] }
  | { t: "left"; node: string; reason: LeftReason }
  | { t: "error"; node?: string; code: LiveErrorCode | string; message: string; version?: number }
  | { t: "ping" };

/** Server messages addressed to one room (an `error` with a `node` included). */
export type RoomServerMessage =
  | Exclude<Extract<ServerMessage, { node: string }>, { t: "error" }>
  | { t: "error"; node: string; code: LiveErrorCode | string; message: string; version?: number };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const PRESENCE_STATES = new Set<PresenceState>(["active", "idle", "away", "reconnecting"]);

/** A person as the server lists them, or null when a field is missing. `color` falls back to 0. */
export function parsePerson(value: unknown): Person | null {
  if (!isObject(value)) return null;
  const { session, userId, name, app, device, state, color, view, since } = value;
  if (!isString(session) || !isString(userId) || !isString(name)) return null;
  const parsedView: PersonView = { activity: "" };
  if (isObject(view)) {
    if (isString(view.activity)) parsedView.activity = view.activity;
    // A node the viewer may not see never arrives; anything that isn't a string is no node.
    if (isString(view.node) && view.node) parsedView.node = view.node;
    if (isString(view.title) && view.title && parsedView.node) parsedView.title = view.title;
  }
  return {
    session,
    userId,
    name,
    app: isString(app) ? app : "web",
    device: isString(device) && device ? device : null,
    state: isString(state) && PRESENCE_STATES.has(state as PresenceState) ? (state as PresenceState) : "active",
    color: isNumber(color) && color >= 0 ? Math.floor(color) : 0,
    view: parsedView,
    since: isString(since) ? since : "",
  };
}

function parseAuthor(value: unknown): LiveAuthor | null {
  if (!isObject(value) || !isString(value.userId) || !isString(value.name)) return null;
  const agent = isObject(value.agent) && isString(value.agent.id) && isString(value.agent.name) ? { id: value.agent.id, name: value.agent.name } : null;
  return {
    userId: value.userId,
    name: value.name,
    agent,
    runId: isString(value.runId) ? value.runId : null,
    device: isString(value.device) && value.device ? value.device : null,
  };
}

function parseLimits(value: unknown): LiveLimits {
  if (!isObject(value)) return DEFAULT_LIMITS;
  const limits = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(DEFAULT_LIMITS) as Array<keyof LiveLimits>) {
    const each = value[key];
    if (isNumber(each) && each > 0) limits[key] = each;
  }
  return limits;
}

/** Reads one text frame. Null for anything that isn't a message this client knows. */
export function parseServerMessage(data: string): ServerMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObject(value) || !isString(value.t)) return null;
  const node = isString(value.node) ? value.node : null;
  switch (value.t) {
    case "ping":
      return { t: "ping" };
    case "welcome": {
      if (!isString(value.session)) return null;
      const people = Array.isArray(value.people) ? value.people.map(parsePerson).filter((p): p is Person => p !== null) : [];
      return { t: "welcome", session: value.session, people, limits: parseLimits(value.limits) };
    }
    case "people": {
      const upsert = Array.isArray(value.upsert) ? value.upsert.map(parsePerson).filter((p): p is Person => p !== null) : undefined;
      const remove = Array.isArray(value.remove) ? value.remove.filter(isString) : undefined;
      return { t: "people", ...(upsert ? { upsert } : {}), ...(remove ? { remove } : {}) };
    }
    case "room": {
      if (!node || (value.kind !== "presence" && value.kind !== "page")) return null;
      const generation = isString(value.generation) ? value.generation : null;
      const version = isNumber(value.version) ? value.version : null;
      // A page room always has its document's generation and version.
      if (value.kind === "page" && (generation === null || version === null)) return null;
      return {
        t: "room",
        node,
        kind: value.kind,
        generation,
        version,
        role: value.role === "seed" ? "seed" : "sync",
        seeding: value.seeding === true,
        writer: value.writer === true,
        readOnly: value.readOnly === true,
        body: value.body === "whole" || value.body === "description" ? value.body : null,
        dirty: value.dirty === true,
      };
    }
    case "writer":
      return node ? { t: "writer", node, writer: value.writer === true, ...(isNumber(value.version) ? { version: value.version } : {}) } : null;
    case "outside": {
      const by = parseAuthor(value.by);
      if (!node || !isNumber(value.version) || !by) return null;
      return { t: "outside", node, version: value.version, kind: value.kind === "restore" ? "restore" : "update", by };
    }
    case "saved": {
      const by = parseAuthor(value.by);
      if (!node || !isNumber(value.version) || !by) return null;
      const editors = Array.isArray(value.editors)
        ? value.editors.filter((e): e is LiveEditor => isObject(e) && isString(e.userId) && isString(e.name)).map((e) => ({ userId: e.userId, name: e.name }))
        : [];
      return { t: "saved", node, version: value.version, by, editors };
    }
    case "left": {
      if (!node) return null;
      const reason = value.reason === "forbidden" || value.reason === "deleted" || value.reason === "too_large" ? value.reason : "closed";
      return { t: "left", node, reason };
    }
    case "error":
      return {
        t: "error",
        ...(node ? { node } : {}),
        code: isString(value.code) ? value.code : "invalid",
        message: isString(value.message) ? value.message : "",
        ...(isNumber(value.version) ? { version: value.version } : {}),
      };
    default:
      return null;
  }
}

const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** A UUID as its 16 bytes, or null when it isn't one. */
export function uuidToBytes(uuid: string): Uint8Array | null {
  if (!UUID.test(uuid)) return null;
  const hex = uuid.replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** 16 bytes as a lower-case UUID with dashes. */
export function bytesToUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** `[channel][node][payload]`, or null when the node isn't a UUID. */
export function encodeFrame(channel: LiveChannel, node: string, payload: Uint8Array): Uint8Array | null {
  const id = uuidToBytes(node);
  if (!id) return null;
  const frame = new Uint8Array(17 + payload.length);
  frame[0] = channel;
  frame.set(id, 1);
  frame.set(payload, 17);
  return frame;
}

export interface LiveFrame {
  channel: LiveChannel;
  node: string;
  payload: Uint8Array;
}

/** A binary frame's parts, or null for a frame too short or on an unknown channel. */
export function decodeFrame(data: Uint8Array): LiveFrame | null {
  if (data.length < 17) return null;
  const channel = data[0];
  if (channel !== CHANNEL_SYNC && channel !== CHANNEL_AWARENESS) return null;
  return { channel, node: bytesToUuid(data.subarray(1, 17)), payload: data.subarray(17) };
}

/** A Yjs update for `seed` and `merged`, which carry it inside the message. */
export const updateToBase64 = (update: Uint8Array): string => toBase64(update);
export const updateFromBase64 = (text: string): Uint8Array => (text ? fromBase64(text) : new Uint8Array(0));

const ACTIVITY = /^[a-z0-9_-]{1,32}$/;

/**
 * A view the server accepts: an activity id of 1 to 32 lower-case letters, digits, `-` and `_`
 * (anything else is refused with 4400 in `hello`), and a node only when it is a UUID.
 */
export function cleanView(view: ClientView): ClientView {
  const activity = ACTIVITY.test(view.activity) ? view.activity : "files";
  return view.node && uuidToBytes(view.node) ? { activity, node: view.node } : { activity };
}

/** `ws(s)://…/v1/live`. The token never goes in the URL, which proxies log. */
export function liveUrl(storageUrl: string): string {
  const url = new URL(`${storageUrl.replace(/\/+$/, "")}/v1/live`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

/** The subprotocols to offer: the live protocol, then the token. */
export function liveProtocols(token: string): string[] {
  return [LIVE_PROTOCOL, `bearer.${token}`];
}
