import { describe, expect, it } from "vitest";
import { inputPieces, readTerminal, RECONNECTS, terminalEventOf, typeInto, wantsCode } from "../terminal-stream";
import type { TerminalEvent } from "../types";

const b64 = (text: string) => btoa(text);

describe("the sign-in terminal's wire", () => {
  it("reads the terminal's bytes and how it ended", () => {
    const output = terminalEventOf("output", JSON.stringify({ data: b64("Paste code here if prompted > ") }));
    expect(output?.type).toBe("output");
    expect(new TextDecoder().decode((output as Extract<TerminalEvent, { type: "output" }>).bytes)).toBe("Paste code here if prompted > ");
    expect(terminalEventOf("ended", JSON.stringify({ reason: "exited", signIn: "signed_in" }))).toEqual({ type: "ended", reason: "exited", signIn: "signed_in", message: null });
    expect(terminalEventOf("ended", JSON.stringify({ reason: "nonsense", signIn: "maybe", message: "Lost." }))).toEqual({ type: "ended", reason: "exited", signIn: "signed_out", message: "Lost." });
    expect(terminalEventOf("other", "{}")).toBeNull();
    expect(terminalEventOf("output", "not json")).toBeNull();
  });

  it("streams events until the terminal ends, and ends a broken stream as closed", async () => {
    const body = ["event: output\ndata: ", JSON.stringify({ data: b64("hello") }), "\n\n", ": ping\n\n", "event: ended\ndata: ", JSON.stringify({ reason: "closed", signIn: "signed_out" }), "\n\n"].join("");
    const events: TerminalEvent[] = [];
    const fetchImpl = (async () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })) as typeof fetch;
    await readTerminal("m1", "t1", (event) => events.push(event), new AbortController().signal, fetchImpl);
    expect(events.map((event) => event.type)).toEqual(["output", "ended"]);
    expect(events[1]).toMatchObject({ reason: "closed" });

    const gone: TerminalEvent[] = [];
    await readTerminal("m1", "t1", (event) => gone.push(event), new AbortController().signal, (async () => new Response("", { status: 404 })) as typeof fetch);
    expect(gone).toEqual([{ type: "ended", reason: "closed", signIn: "signed_out", message: "This sign-in isn't open any more. Start a new one." }]);
  });

  it("connects again when the stream breaks before the terminal ended, and gives up after a few tries", async () => {
    const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const sse = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    // An API instance stopped mid-stream (a deploy): the next connection reaches another and gets the rest.
    const answers = [sse(frame("output", { data: b64("Paste code here if prompted > ") })), sse(frame("output", { data: b64("Login successful") }) + frame("ended", { reason: "exited", signIn: "signed_in" }))];
    const events: TerminalEvent[] = [];
    await readTerminal("m1", "t1", (event) => events.push(event), new AbortController().signal, (async () => answers.shift()!) as typeof fetch, 0);
    expect(events.map((event) => event.type)).toEqual(["output", "output", "ended"]);
    expect(events[2]).toMatchObject({ reason: "exited", signIn: "signed_in" });

    // The terminal went meanwhile: the reconnect hears so.
    const gone = [sse(frame("output", { data: b64("hello") })), new Response("", { status: 404 })];
    const goneEvents: TerminalEvent[] = [];
    await readTerminal("m1", "t1", (event) => goneEvents.push(event), new AbortController().signal, (async () => gone.shift()!) as typeof fetch, 0);
    expect(goneEvents.at(-1)).toEqual({ type: "ended", reason: "closed", signIn: "signed_out", message: "This sign-in isn't open any more. Start a new one." });

    // Nothing answers: a few tries, then closed.
    let tries = 0;
    const down = (async () => {
      tries += 1;
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const downEvents: TerminalEvent[] = [];
    await readTerminal("m1", "t1", (event) => downEvents.push(event), new AbortController().signal, down, 0);
    expect(tries).toBe(RECONNECTS + 1);
    expect(downEvents).toEqual([{ type: "ended", reason: "closed", signIn: "signed_out", message: null }]);
  });

  it("sends keystrokes in order, in pieces of at most 4 KiB, and stops once it ended", async () => {
    expect(inputPieces("abc")).toEqual(["abc"]);
    expect(inputPieces("é".repeat(3000)).every((piece) => new TextEncoder().encode(piece).length <= 4096)).toBe(true);
    const sent: unknown[] = [];
    const ok = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    expect(await typeInto("m1", "t1", "code\r", ok)).toBe(true);
    expect(sent).toEqual([{ data: "code\r" }]);
    const ended = (async () => new Response(null, { status: 409 })) as typeof fetch;
    expect(await typeInto("m1", "t1", "late", ended)).toBe(false);
  });

  it("knows when Claude Code waits for the code", () => {
    expect(wantsCode("If the browser didn't open, visit: https://claude.ai/…\r\n Paste code here if prompted > ")).toBe(true);
    expect(wantsCode("Opening browser to sign in…")).toBe(false);
  });
});
