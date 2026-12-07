import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StorageCredentials } from "@/lib/storage/token-manager";
import { LiveClient, type LiveSocket, type LiveStatus, type RoomListener } from "../live-client";
import { CHANNEL_AWARENESS, decodeFrame, encodeFrame, LIVE_PROTOCOL, type ClientMessage, type RoomServerMessage } from "../protocol";

const NODE = "8c2e5a3c-1f2b-4c3d-9e8f-0a1b2c3d4e5f";

class ScriptedSocket implements LiveSocket {
  binaryType = "arraybuffer";
  onopen: LiveSocket["onopen"] = null;
  onmessage: LiveSocket["onmessage"] = null;
  onclose: LiveSocket["onclose"] = null;
  onerror: LiveSocket["onerror"] = null;
  readonly sent: Array<string | Uint8Array> = [];
  closedWith: { code?: number; reason?: string } | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}
  get token() {
    return this.protocols.find((p) => p.startsWith("bearer."))?.slice("bearer.".length) ?? null;
  }
  get messages(): ClientMessage[] {
    return this.sent.filter((each): each is string => typeof each === "string").map((each) => JSON.parse(each) as ClientMessage);
  }
  open() {
    this.onopen?.({});
  }
  receive(message: unknown) {
    this.onmessage?.({ data: typeof message === "string" || message instanceof Uint8Array ? message : JSON.stringify(message) });
  }
  welcome(session = "s_1") {
    this.receive({ t: "welcome", session, people: [], limits: {} });
  }
  serverClose(code: number, reason = "") {
    this.onclose?.({ code, reason });
  }
  send(data: string | Uint8Array) {
    this.sent.push(data);
  }
  close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
  }
}

function fakeTokens() {
  let issued = 0;
  let current: string | null = null;
  const listeners = new Set<(credentials: StorageCredentials | null) => void>();
  const credentials = (token: string): StorageCredentials => ({ token, storageUrl: "http://localhost:4303", expiresAt: Infinity, refreshAt: Infinity });
  return {
    getToken: vi.fn(async () => credentials((current ??= `token-${++issued}`))),
    invalidate: vi.fn((token?: string) => {
      if (token === undefined || token === current) current = null;
    }),
    subscribe(listener: (credentials: StorageCredentials | null) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The manager refreshed a minute before expiry. */
    refresh() {
      current = `token-${++issued}`;
      for (const listener of listeners) listener(credentials(current));
    },
  };
}

function setup(options: { probe?: () => Promise<"off" | "unknown"> } = {}) {
  const sockets: ScriptedSocket[] = [];
  const tokens = fakeTokens();
  const statuses: LiveStatus[] = [];
  const problems: Array<number | string> = [];
  const client = new LiveClient({
    tokens,
    tab: "tab-0123456789",
    createSocket: (url, protocols) => {
      const socket = new ScriptedSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    probe: options.probe,
    onStatusChange: (status) => statuses.push(status),
    onProblem: (problem) => problems.push(problem.code),
    random: () => 0.5,
  });
  const latest = () => sockets[sockets.length - 1]!;
  return { client, sockets, latest, tokens, statuses, problems };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

function listener(have: () => string | null = () => null) {
  const messages: RoomServerMessage[] = [];
  const frames: Array<[number, Uint8Array]> = [];
  let drops = 0;
  const room: RoomListener = {
    joinRequest: () => ({ kind: "page", body: "whole", ...(have() ? { have: { generation: have()! } } : {}) }),
    onMessage: (message) => messages.push(message),
    onFrame: (channel, payload) => frames.push([channel, payload]),
    onDisconnect: () => drops++,
  };
  return { room, messages, frames, drops: () => drops };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the live socket", () => {
  it("offers the token as a subprotocol, never in the URL, and says hello first", async () => {
    const { client, latest } = setup();
    client.setPresence("active", { activity: "files", node: NODE });
    client.start();
    await flush();
    const socket = latest();
    expect(socket.url).toBe("ws://localhost:4303/v1/live");
    expect(socket.protocols).toEqual([LIVE_PROTOCOL, "bearer.token-1"]);
    socket.open();
    expect(socket.messages[0]).toEqual({ t: "hello", tab: "tab-0123456789", app: "web", state: "active", view: { activity: "files", node: NODE } });
  });

  it("is live once welcomed, and sends view changes after a short wait", async () => {
    const { client, latest, statuses } = setup();
    client.start();
    await flush();
    latest().open();
    expect(client.status).toBe("connecting");
    latest().welcome("s_9");
    expect(client.status).toBe("live");
    expect(client.session).toBe("s_9");
    client.setPresence("idle", { activity: "chats" });
    client.setPresence("away", { activity: "chats" });
    expect(latest().messages.filter((m) => m.t === "view")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(250);
    expect(latest().messages.filter((m) => m.t === "view")).toEqual([{ t: "view", state: "away", view: { activity: "chats" } }]);
    expect(statuses).toEqual(["connecting", "live"]);
  });

  it("sends a refreshed token in-band, without reconnecting", async () => {
    const { client, latest, sockets, tokens } = setup();
    client.start();
    await flush();
    latest().open();
    latest().welcome();
    tokens.refresh();
    expect(latest().messages.at(-1)).toEqual({ t: "token", token: "token-2" });
    expect(sockets).toHaveLength(1);
  });

  it("gets a new token and reconnects at once on 4401, then backs off if it keeps failing", async () => {
    const { client, latest, sockets, tokens } = setup();
    client.start();
    await flush();
    latest().open();
    latest().welcome();
    latest().serverClose(4401, "token");
    await flush();
    expect(tokens.invalidate).toHaveBeenCalledWith("token-1");
    expect(sockets).toHaveLength(2);
    expect(latest().token).toBe("token-2");
    latest().open();
    latest().serverClose(4401);
    await flush();
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(3);
  });

  it("stops for good on 4403 and on 4400, and says why", async () => {
    for (const code of [4403, 4400]) {
      const { client, latest, sockets, problems } = setup();
      client.start();
      await flush();
      latest().open();
      latest().serverClose(code);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(client.status).toBe("failed");
      expect(sockets).toHaveLength(1);
      expect(problems).toEqual([code]);
    }
  });

  it("waits 10 to 30 s when overloaded, 10 s when rate-limited, and backs off on a restart", async () => {
    const overloaded = setup();
    overloaded.client.start();
    await flush();
    overloaded.latest().open();
    overloaded.latest().serverClose(1013);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(overloaded.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20_001);
    expect(overloaded.sockets).toHaveLength(2);

    const limited = setup();
    limited.client.start();
    await flush();
    limited.latest().open();
    limited.latest().serverClose(4429);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(limited.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(limited.sockets).toHaveLength(2);

    const restart = setup();
    restart.client.start();
    await flush();
    restart.latest().open();
    restart.latest().welcome();
    restart.latest().serverClose(1001);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(restart.sockets).toHaveLength(2);
    expect(restart.client.status).toBe("reconnecting");
  });

  it("reconnects with the same tab id and joins its rooms again, offering the generation it holds", async () => {
    const { client, latest } = setup();
    client.start();
    await flush();
    latest().open();
    latest().welcome();
    let generation: string | null = null;
    const room = listener(() => generation);
    client.openRoom(NODE, room.room);
    expect(latest().messages.at(-1)).toEqual({ t: "join", node: NODE, kind: "page", body: "whole" });
    generation = "g-1";
    latest().serverClose(1001);
    expect(room.drops()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    latest().open();
    expect(latest().messages[0]).toMatchObject({ t: "hello", tab: "tab-0123456789" });
    latest().welcome();
    expect(latest().messages.at(-1)).toEqual({ t: "join", node: NODE, kind: "page", body: "whole", have: { generation: "g-1" } });
  });

  it("routes room messages and frames to their room, and leaves when asked", async () => {
    const { client, latest } = setup();
    client.start();
    await flush();
    latest().open();
    latest().welcome();
    const room = listener();
    const leave = client.openRoom(NODE, room.room);
    latest().receive({ t: "writer", node: NODE, writer: true });
    latest().receive({ t: "writer", node: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091", writer: true });
    latest().receive(encodeFrame(CHANNEL_AWARENESS, NODE, new Uint8Array([1, 2, 3]))!);
    latest().receive({ t: "someday", node: NODE });
    expect(room.messages).toEqual([{ t: "writer", node: NODE, writer: true }]);
    expect(room.frames.map(([channel, payload]) => [channel, [...payload]])).toEqual([[1, [1, 2, 3]]]);
    expect(client.sendFrame(CHANNEL_AWARENESS, NODE, new Uint8Array([9]))).toBe(true);
    const frame = decodeFrame(latest().sent.at(-1) as Uint8Array)!;
    expect(frame).toMatchObject({ channel: 1, node: NODE });
    leave();
    expect(latest().messages.at(-1)).toEqual({ t: "leave", node: NODE });
  });

  it("treats a minute without a frame as a dead link once the server has pinged", async () => {
    const { client, latest, sockets } = setup();
    client.start();
    await flush();
    latest().open();
    latest().welcome();
    // No ping yet: a quiet socket isn't dead.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(1);
    latest().receive({ t: "ping" });
    await vi.advanceTimersByTimeAsync(59_000);
    latest().receive({ t: "ping" });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets[0]!.closedWith).toEqual({ code: 4000, reason: "idle" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(2);
  });

  it("stays on versions when the server runs with live off (404 before the upgrade)", async () => {
    const probe = vi.fn(async () => "off" as const);
    const { client, latest, sockets } = setup({ probe });
    client.start();
    await flush();
    latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(1_000);
    latest().serverClose(1006);
    await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(client.status).toBe("off");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(2);
  });

  it("keeps trying while the server is only unreachable", async () => {
    const probe = vi.fn(async () => "unknown" as const);
    const { client, latest, sockets } = setup({ probe });
    client.start();
    await flush();
    for (let i = 0; i < 3; i++) {
      latest().serverClose(1006);
      await vi.advanceTimersByTimeAsync(30_000);
    }
    expect(probe).toHaveBeenCalledTimes(1);
    expect(client.status).toBe("reconnecting");
    expect(sockets.length).toBeGreaterThanOrEqual(4);
  });
});
