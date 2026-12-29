import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FetchEvents } from "../fetch-events";

/** A server's side of one connection: the test writes to it, drops it, and sees when it was given up. */
function connection() {
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (controller) => void (out = controller) });
  return { response: new Response(body), write: (text: string) => out.enqueue(new TextEncoder().encode(text)), drop: () => out.close() };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("events read over fetch", () => {
  it("hands each event to its type's listeners, also one that comes in two pieces", async () => {
    const link = connection();
    const events = new FetchEvents("https://api.acme.example/v1/me/events", async () => link.response);
    const heard: string[] = [];
    let opened = 0;
    events.onopen = () => opened++;
    events.addEventListener("chat.messages.updated", (event) => heard.push(event.data));
    link.write(": connected\n\nevent: chat.messages.updated\nda");
    await settle();
    link.write('ta: {"chatId":"c1"}\n\nevent: agent-files\ndata: {}\n\n');
    await settle();
    expect(opened).toBe(1);
    expect(heard).toEqual(['{"chatId":"c1"}']);
    events.close();
  });

  it("opens a dropped connection again by itself", async () => {
    const links = [connection(), connection()];
    const read = vi.fn(async () => links[read.mock.calls.length - 1]!.response);
    const events = new FetchEvents("https://api.acme.example/v1/me/events", read);
    const states: number[] = [];
    events.onopen = () => states.push(events.readyState);
    events.onerror = () => states.push(events.readyState);
    await settle();
    links[0]!.drop();
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(states).toEqual([1, 0, 1]);
    events.close();
  });

  it("gives up one that says nothing for a minute, and opens another", async () => {
    const read = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({ start: (out) => init?.signal?.addEventListener("abort", () => out.error(new Error("aborted"))) });
      return new Response(body);
    });
    const events = new FetchEvents("https://api.acme.example/v1/me/events", read);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(2);
    events.close();
  });

  it("closes for good when it is refused, and never asks again once closed", async () => {
    const read = vi.fn(async () => new Response(null, { status: 403 }));
    const events = new FetchEvents("https://api.acme.example/v1/me/events", read);
    const states: number[] = [];
    events.onerror = () => states.push(events.readyState);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(states).toEqual([2]);
    expect(read).toHaveBeenCalledTimes(1);

    const link = connection();
    const again = vi.fn(async () => link.response);
    const closed = new FetchEvents("https://api.acme.example/v1/me/events", again);
    await settle();
    closed.close();
    link.drop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(again).toHaveBeenCalledTimes(1);
  });
});
