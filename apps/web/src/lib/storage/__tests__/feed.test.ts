import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { event } from "@/test/fixtures";
import {
  FEED_PROTOCOL,
  FeedClient,
  feedProtocols,
  feedUrl,
  RELOAD_REQUIRED_CLOSE_CODE,
  TOKEN_EXPIRED_CLOSE_CODE,
  type FeedSocket,
  type FeedStatus,
} from "../feed";
import type { StorageCredentials } from "../token-manager";
import type { FeedEvent } from "../types";

class FakeSocket implements FeedSocket {
  onopen: FeedSocket["onopen"] = null;
  onmessage: FeedSocket["onmessage"] = null;
  onclose: FeedSocket["onclose"] = null;
  onerror: FeedSocket["onerror"] = null;
  closedWith: { code?: number; reason?: string } | null = null;
  readonly url: URL;
  readonly protocols: string[];

  constructor(url: string, protocols: string[]) {
    this.url = new URL(url);
    this.protocols = protocols;
  }

  get since() {
    return this.url.searchParams.get("since");
  }

  /** The token, as the client offers it: the `bearer.<token>` subprotocol. */
  get token() {
    return this.protocols.find((p) => p.startsWith("bearer."))?.slice("bearer.".length) ?? null;
  }

  open() {
    this.onopen?.({});
  }

  send(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  serverClose(code: number, reason = "") {
    this.onclose?.({ code, reason });
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
  }
}

/** Issues token-1, token-2, … and drops the current one on invalidate, like the real manager. */
function fakeTokens() {
  let issued = 0;
  let current: string | null = null;
  return {
    getToken: vi.fn(async (): Promise<StorageCredentials> => {
      current ??= `token-${++issued}`;
      return { token: current, storageUrl: "http://localhost:4303", expiresAt: Infinity, refreshAt: Infinity };
    }),
    invalidate: vi.fn((token?: string) => {
      if (token === undefined || token === current) current = null;
    }),
  };
}

function setup(options: { cursor?: string | null } = {}) {
  const sockets: FakeSocket[] = [];
  const tokens = fakeTokens();
  const events: FeedEvent[] = [];
  const statuses: FeedStatus[] = [];
  let cursor = options.cursor === undefined ? "10" : options.cursor;
  const feed = new FeedClient({
    tokens,
    getCursor: () => cursor,
    onEvent: (e) => {
      events.push(e);
      cursor = String(e.seq);
    },
    onStatusChange: (s) => statuses.push(s),
    createSocket: (url, protocols) => {
      const socket = new FakeSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    random: () => 0.5, // no jitter: delays are exactly 1 s, 2 s, 4 s…
  });
  const latest = () => sockets[sockets.length - 1]!;
  return { feed, sockets, latest, tokens, events, statuses, setCursor: (c: string | null) => (cursor = c) };
}

/** Lets pending promises (the token fetch) settle without moving the clock. */
const flush = () => vi.advanceTimersByTimeAsync(0);

/** Moves the clock, then lets any connect it started finish. */
async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("feed URL", () => {
  it("switches to ws(s) and passes the cursor", () => {
    expect(feedUrl("http://localhost:4303", "42")).toBe("ws://localhost:4303/v1/feed?since=42");
    expect(feedUrl("https://storage.example.com/", null)).toBe("wss://storage.example.com/v1/feed");
    expect(feedUrl("https://example.com/storage", "7")).toBe("wss://example.com/storage/v1/feed?since=7");
  });

  it("offers the token as a subprotocol, next to the feed's own", () => {
    expect(feedProtocols("abc.def-ghi_jkl")).toEqual([FEED_PROTOCOL, "bearer.abc.def-ghi_jkl"]);
    expect(FEED_PROTOCOL).toBe("otterflo.feed");
  });
});

describe("feed client", () => {
  it("connects from the cursor and passes events on", async () => {
    const { feed, latest, events, statuses } = setup();
    feed.start();
    await flush();
    expect(latest().since).toBe("10");
    expect(latest().token).toBe("token-1");
    expect(feed.status).toBe("connecting");

    latest().open();
    expect(feed.status).toBe("live");
    latest().send({ type: "ping" });
    latest().send({ type: "event", event: event({ seq: 11, nodeId: "a", kind: "create" }) });
    latest().send("not json");
    latest().send({ type: "something-else" });
    expect(events.map((e) => e.seq)).toEqual([11]);
    expect(statuses).toEqual(["connecting", "live"]);
    feed.stop();
  });

  it("never puts the token in the URL", async () => {
    const { feed, latest } = setup();
    feed.start();
    await flush();
    expect(latest().url.toString()).toBe("ws://localhost:4303/v1/feed?since=10");
    expect(latest().url.toString()).not.toContain("token-1");
    expect(latest().protocols).toEqual(["otterflo.feed", "bearer.token-1"]);
    feed.stop();
  });

  it("omits since when there is no cursor yet", async () => {
    const { feed, latest } = setup({ cursor: null });
    feed.start();
    await flush();
    expect(latest().since).toBeNull();
    feed.stop();
  });

  it("on 4401, fetches a fresh token and reconnects at once from the last cursor", async () => {
    const { feed, sockets, latest, tokens } = setup();
    feed.start();
    await flush();
    latest().open();
    latest().send({ type: "event", event: event({ seq: 11, nodeId: "a", kind: "create" }) });
    latest().send({ type: "event", event: event({ seq: 12, nodeId: "b", kind: "create" }) });

    // Later (pings keep it alive) the token runs out.
    await advance(25_000);
    latest().send({ type: "ping" });
    await advance(5_000);
    latest().serverClose(TOKEN_EXPIRED_CLOSE_CODE, "token expired");
    expect(tokens.invalidate).toHaveBeenCalledWith("token-1");
    expect(feed.status).toBe("reconnecting");

    await flush();
    expect(sockets).toHaveLength(2);
    expect(latest().token).toBe("token-2");
    expect(latest().since).toBe("12");
    latest().open();
    expect(feed.status).toBe("live");
    feed.stop();
  });

  it("backs off when the server keeps rejecting tokens right after connecting", async () => {
    const { feed, sockets, latest } = setup();
    feed.start();
    await flush();
    latest().open();
    await advance(30_000);
    latest().serverClose(TOKEN_EXPIRED_CLOSE_CODE);
    await flush();
    expect(sockets).toHaveLength(2); // the expected expiry: straight back

    latest().open();
    latest().serverClose(TOKEN_EXPIRED_CLOSE_CODE); // rejected at once: something is wrong
    await flush();
    expect(sockets).toHaveLength(2);
    await advance(999);
    expect(sockets).toHaveLength(2);
    await advance(1);
    expect(sockets).toHaveLength(3);
    feed.stop();
  });

  it("reconnects with growing delays while the service is down, and resets once it is back", async () => {
    const { feed, sockets, latest, statuses } = setup();
    feed.start();
    await flush();
    latest().open();
    latest().serverClose(1006);
    expect(feed.status).toBe("reconnecting");

    // 1 s, then 2 s, then 4 s.
    for (const [delay, expected] of [
      [1_000, 2],
      [2_000, 3],
      [4_000, 4],
    ] as const) {
      await advance(delay - 1);
      expect(sockets).toHaveLength(expected - 1);
      await advance(1);
      expect(sockets).toHaveLength(expected);
      if (expected < 4) latest().serverClose(1006);
    }

    latest().open();
    latest().serverClose(1001);
    await advance(1_000);
    expect(sockets).toHaveLength(5);
    expect(statuses).toEqual(["connecting", "live", "reconnecting", "live", "reconnecting"]);
    feed.stop();
  });

  it("reconnects from the cursor as it is at reconnect time", async () => {
    const { feed, latest, setCursor } = setup();
    feed.start();
    await flush();
    latest().open();
    latest().serverClose(1006);
    setCursor("99"); // for example, a tree refresh moved it on
    await advance(1_000);
    expect(latest().since).toBe("99");
    feed.stop();
  });

  it("caps the delay", async () => {
    const sockets: FakeSocket[] = [];
    const feed = new FeedClient({
      tokens: fakeTokens(),
      getCursor: () => "1",
      onEvent: () => {},
      createSocket: (url, protocols) => {
        const s = new FakeSocket(url, protocols);
        sockets.push(s);
        return s;
      },
      backoff: { initialMs: 1_000, maxMs: 5_000 },
      random: () => 0.5,
    });
    feed.start();
    await flush();
    for (let i = 0; i < 6; i++) {
      sockets[sockets.length - 1]!.serverClose(1006);
      await advance(5_000);
    }
    expect(sockets).toHaveLength(7);
    feed.stop();
  });

  it("retries when the token can't be fetched", async () => {
    const { feed, sockets, tokens } = setup();
    tokens.getToken.mockRejectedValueOnce(new Error("API down"));
    feed.start();
    await flush();
    expect(sockets).toHaveLength(0);
    expect(feed.status).toBe("reconnecting");
    await advance(1_000);
    expect(sockets).toHaveLength(1);
    feed.stop();
  });

  it("replaces a connection that has gone silent", async () => {
    const { feed, sockets, latest } = setup();
    feed.start();
    await flush();
    const first = latest();
    first.open();
    await advance(25_000);
    first.send({ type: "ping" });
    await advance(59_999);
    expect(first.closedWith).toBeNull();
    await advance(1);
    expect(first.closedWith?.code).toBe(4000);
    await advance(1_000);
    expect(sockets).toHaveLength(2);
    feed.stop();
  });

  it("skips the wait when asked to reconnect now", async () => {
    const { feed, sockets, latest } = setup();
    feed.start();
    await flush();
    latest().serverClose(1006);
    feed.reconnectNow();
    await flush();
    expect(sockets).toHaveLength(2);
    feed.stop();
  });

  it("stops for good: closes the socket and never reconnects", async () => {
    const { feed, sockets, latest } = setup();
    feed.start();
    await flush();
    latest().open();
    feed.stop();
    expect(latest().closedWith?.code).toBe(1000);
    expect(feed.status).toBe("stopped");
    latest().serverClose(1006);
    await advance(60_000);
    expect(sockets).toHaveLength(1);
  });

  it("doesn't open a socket if stopped while fetching the token", async () => {
    const { feed, sockets } = setup();
    feed.start();
    feed.stop();
    await flush();
    expect(sockets).toHaveLength(0);
  });

  it("on 4410, stops and asks for a full reload instead of replaying from a stale cursor", async () => {
    const sockets: FakeSocket[] = [];
    const onReloadRequired = vi.fn();
    const feed = new FeedClient({
      tokens: fakeTokens(),
      getCursor: () => "10",
      onEvent: () => {},
      onReloadRequired,
      createSocket: (url, protocols) => {
        const socket = new FakeSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
      random: () => 0.5,
    });
    feed.start();
    await flush();
    sockets[0]!.open();
    sockets[0]!.serverClose(RELOAD_REQUIRED_CLOSE_CODE, "cursor too old");
    expect(onReloadRequired).toHaveBeenCalledTimes(1);
    expect(feed.status).toBe("reconnecting");
    await advance(60_000);
    expect(sockets).toHaveLength(1);

    // The caller reloads the tree, then starts the feed again from the new cursor.
    feed.start();
    await flush();
    expect(sockets).toHaveLength(2);
    feed.stop();
  });

  it("keeps retrying on 4410 when nobody handles reloads", async () => {
    const { feed, sockets, latest } = setup();
    feed.start();
    await flush();
    latest().open();
    latest().serverClose(RELOAD_REQUIRED_CLOSE_CODE);
    await advance(1_000);
    expect(sockets).toHaveLength(2);
    feed.stop();
  });

  it("keeps the feed running when the event handler throws", async () => {
    const sockets: FakeSocket[] = [];
    const seen: number[] = [];
    const feed = new FeedClient({
      tokens: fakeTokens(),
      getCursor: () => "1",
      onEvent: (e) => {
        seen.push(e.seq);
        if (e.seq === 2) throw new Error("bad handler");
      },
      createSocket: (url, protocols) => {
        const s = new FakeSocket(url, protocols);
        sockets.push(s);
        return s;
      },
    });
    const errors: unknown[] = [];
    const queue = vi.spyOn(globalThis, "queueMicrotask").mockImplementation((fn) => {
      try {
        fn();
      } catch (error) {
        errors.push(error);
      }
    });
    feed.start();
    await flush();
    sockets[0]!.open();
    sockets[0]!.send({ type: "event", event: event({ seq: 2, nodeId: "a", kind: "create" }) });
    sockets[0]!.send({ type: "event", event: event({ seq: 3, nodeId: "b", kind: "create" }) });
    expect(seen).toEqual([2, 3]);
    expect(errors).toHaveLength(1);
    expect(feed.status).toBe("live");
    queue.mockRestore();
    feed.stop();
  });
});
