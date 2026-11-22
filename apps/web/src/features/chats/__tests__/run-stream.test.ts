import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RunStreamClient, runEventsUrl, type RunStreamStatus } from "../run-stream";
import type { RunEvent } from "../run-types";

const encoder = new TextEncoder();

/** A `text/event-stream` response the test writes to. */
function stream(status = 200) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: new Response(status === 200 ? body : JSON.stringify({ error: { code: "x", message: "no" } }), { status }),
    send(event: string, data: Record<string, unknown> & { seq: number }) {
      controller.enqueue(encoder.encode(`id: ${data.seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    },
    raw(text: string) {
      controller.enqueue(encoder.encode(text));
    },
    close() {
      controller.close();
    },
    drop() {
      controller.error(new TypeError("network error"));
    },
  };
}

type Stream = ReturnType<typeof stream>;

function setup(options: { since?: number } = {}) {
  const requests: string[] = [];
  const replies: Array<Stream | Error> = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    requests.push(String(input));
    const reply = replies.shift();
    if (!reply) throw new TypeError("no server");
    if (reply instanceof Error) throw reply;
    return reply.response;
  });
  const events: RunEvent[] = [];
  const statuses: RunStreamStatus[] = [];
  let since = options.since ?? 0;
  const client = new RunStreamClient({
    apiUrl: "http://api.test",
    runId: "run-1",
    getSince: () => since,
    onEvent: (event) => {
      events.push(event);
      since = event.seq;
    },
    onStatusChange: (status) => statuses.push(status),
    fetch: fetch as unknown as typeof globalThis.fetch,
    random: () => 0.5, // no jitter: delays are exactly 1 s, 2 s, 4 s…
  });
  const next = (reply: Stream | Error = stream()) => {
    replies.push(reply);
    return reply;
  };
  return { client, requests, events, statuses, next, fetch };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("run event stream", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads events in order and stops for good after the run's last one", async () => {
    const { client, requests, events, statuses, next } = setup();
    const server = next() as Stream;
    client.start();
    await settle();
    expect(requests).toEqual(["http://api.test/v1/runs/run-1/events?since=0"]);
    expect(statuses).toEqual(["connecting", "live"]);

    server.raw(": connected\n\n");
    server.send("run.started", { seq: 1, run: null });
    server.send("message.delta", { seq: 2, text: "Hello" });
    server.send("run.finished", { seq: 3, status: "finished", summary: "Hello", usage: null, changedFiles: [], conflicts: [] });
    await settle();
    expect(events.map((event) => event.type)).toEqual(["run.started", "message.delta", "run.finished"]);
    expect(client.status).toBe("ended");
    expect(client.running).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests).toHaveLength(1);
  });

  it("reconnects with ?since= the last seq after the connection drops, without repeating events", async () => {
    const { client, requests, events, statuses, next } = setup();
    const first = next() as Stream;
    client.start();
    await settle();
    first.send("message.delta", { seq: 1, text: "Hel" });
    first.send("message.delta", { seq: 2, text: "lo" });
    await settle();
    first.drop();
    await settle();
    expect(client.status).toBe("reconnecting");

    const second = next() as Stream;
    await vi.advanceTimersByTimeAsync(999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests[1]).toBe("http://api.test/v1/runs/run-1/events?since=2");

    // A server that replays from an older point still delivers each event once.
    second.send("message.delta", { seq: 2, text: "lo" });
    second.send("message.delta", { seq: 3, text: "!" });
    await settle();
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(statuses).toEqual(["connecting", "live", "reconnecting", "live"]);
    client.stop();
  });

  it("backs off while the API can't be reached, then resumes", async () => {
    const { client, requests, next } = setup({ since: 5 });
    next(new TypeError("offline"));
    next(new TypeError("offline"));
    client.start();
    await settle();
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(requests).toHaveLength(2);
    next();
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(3);
    expect(requests[2]).toBe("http://api.test/v1/runs/run-1/events?since=5");
    expect(client.status).toBe("live");
    client.stop();
  });

  it("skips the wait when told the browser is back online", async () => {
    const { client, requests, next } = setup();
    next(new TypeError("offline"));
    client.start();
    await settle();
    next();
    client.reconnectNow();
    await settle();
    expect(requests).toHaveLength(2);
    expect(client.status).toBe("live");
    client.stop();
  });

  it("reconnects when the server closes the stream before the run ended", async () => {
    const { client, requests, next } = setup();
    const first = next() as Stream;
    client.start();
    await settle();
    first.send("message.delta", { seq: 1, text: "Hi" });
    first.close();
    await settle();
    next();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests[1]).toBe("http://api.test/v1/runs/run-1/events?since=1");
    client.stop();
  });

  it("drops a silent connection and reads again", async () => {
    const { client, requests, next } = setup();
    next();
    client.start();
    await settle();
    next();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.status).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests).toHaveLength(2);
    client.stop();
  });

  it("stops at 403 (content hidden) and 404 without retrying", async () => {
    const hidden = setup();
    hidden.next(stream(403));
    hidden.client.start();
    await settle();
    expect(hidden.client.status).toBe("hidden");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(hidden.requests).toHaveLength(1);

    const missing = setup();
    missing.next(stream(404));
    missing.client.start();
    await settle();
    expect(missing.client.status).toBe("not_found");
  });

  it("retries a server error", async () => {
    const { client, requests, next } = setup();
    next(stream(502));
    client.start();
    await settle();
    expect(client.status).toBe("reconnecting");
    next();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests).toHaveLength(2);
    expect(client.status).toBe("live");
    client.stop();
  });

  it("builds the events URL", () => {
    expect(runEventsUrl("http://api.test/", "a b", 7.9)).toBe("http://api.test/v1/runs/a%20b/events?since=7");
  });
});
