import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { meEventsConnected, meEventsUrl, setMeEventSourceForTests, subscribeMeEvent } from "../me-events";

/** A stand-in for EventSource: the test opens, refuses and sends events. */
class FakeSource {
  static made: FakeSource[] = [];
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  constructor(readonly url: string) {
    FakeSource.made.push(this);
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  send(type: string, data: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
  refuse() {
    this.readyState = 2;
    this.onerror?.(new Event("error"));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.made = [];
  setMeEventSourceForTests((url) => new FakeSource(url));
});

afterEach(() => {
  setMeEventSourceForTests(null);
  vi.useRealTimers();
});

describe("the person's events in a browser", () => {
  it("asks for GitHub's events and the chats'", () => {
    expect(meEventsUrl("https://api.acme.example")).toBe("https://api.acme.example/v1/me/events?only=github,chats");
  });

  it("asks a server that refuses both for GitHub's alone, at once", () => {
    const branches: unknown[] = [];
    const stop = subscribeMeEvent("github.branch.updated", (data) => branches.push(data));
    FakeSource.made[0]!.refuse();
    expect(FakeSource.made.map((source) => new URL(source.url).search)).toEqual(["?only=github,chats", "?only=github"]);
    FakeSource.made[1]!.open();
    FakeSource.made[1]!.send("github.branch.updated", { mountId: "m1" });
    expect(branches).toEqual([{ mountId: "m1" }]);
    vi.advanceTimersByTime(120_000);
    expect(FakeSource.made).toHaveLength(2);
    stop();
  });

  it("waits a minute when that is refused too, then asks for both again", () => {
    const stop = subscribeMeEvent("chat.messages.updated", () => undefined);
    FakeSource.made[0]!.refuse();
    FakeSource.made[1]!.refuse();
    vi.advanceTimersByTime(59_000);
    expect(FakeSource.made).toHaveLength(2);
    vi.advanceTimersByTime(1_000);
    expect(new URL(FakeSource.made[2]!.url).search).toBe("?only=github,chats");
    stop();
  });

  it("opens one stream for every listener, and hands each event to its type's listeners", () => {
    const changes: unknown[] = [];
    const branches: unknown[] = [];
    const stop1 = subscribeMeEvent("github.changes.updated", (data) => changes.push(data));
    const stop2 = subscribeMeEvent("github.branch.updated", (data) => branches.push(data));
    expect(FakeSource.made).toHaveLength(1);
    const source = FakeSource.made[0]!;
    source.open();
    expect(meEventsConnected()).toBe(true);
    source.send("github.changes.updated", { mountId: "m1", what: "turn" });
    source.send("github.branch.updated", { mountId: "m1" });
    source.send("agent-files", { ignored: true });
    expect(changes).toEqual([{ mountId: "m1", what: "turn" }]);
    expect(branches).toEqual([{ mountId: "m1" }]);
    stop1();
    stop2();
  });

  it("keeps the stream a few seconds after the last listener, for the next screen", () => {
    const stop = subscribeMeEvent("github.changes.updated", () => undefined);
    const source = FakeSource.made[0]!;
    stop();
    vi.advanceTimersByTime(4_000);
    const again = subscribeMeEvent("github.pull.updated", () => undefined);
    expect(FakeSource.made).toHaveLength(1);
    again();
    vi.advanceTimersByTime(5_000);
    expect(source.closed).toBe(true);
    expect(meEventsConnected()).toBe(false);
  });

  it("tries a refused stream again a minute later, and says it is down meanwhile", () => {
    const stop = subscribeMeEvent("github.changes.updated", () => undefined);
    FakeSource.made[0]!.open();
    FakeSource.made[0]!.refuse();
    expect(meEventsConnected()).toBe(false);
    vi.advanceTimersByTime(59_000);
    expect(FakeSource.made).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(FakeSource.made).toHaveLength(2);
    stop();
  });

  it("never lets one listener's error stop another's", () => {
    const seen: unknown[] = [];
    const stop1 = subscribeMeEvent("github.changes.updated", () => {
      throw new Error("boom");
    });
    const stop2 = subscribeMeEvent("github.changes.updated", (data) => seen.push(data));
    FakeSource.made[0]!.send("github.changes.updated", { a: 1 });
    expect(seen).toEqual([{ a: 1 }]);
    stop1();
    stop2();
  });
});
