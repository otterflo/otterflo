import { describe, expect, it } from "vitest";
import { SseParser } from "../sse";

describe("server-sent events parser", () => {
  it("reads named events with ids, skipping comments", () => {
    const parser = new SseParser();
    const messages = parser.push(': connected\n\nid: 1\nevent: run.started\ndata: {"seq":1}\n\n: ping\n\nid: 2\nevent: message.delta\ndata: {"seq":2,"text":"Hi"}\n\n');
    expect(messages).toEqual([
      { event: "run.started", data: '{"seq":1}', id: "1" },
      { event: "message.delta", data: '{"seq":2,"text":"Hi"}', id: "2" },
    ]);
    expect(parser.lastEventId).toBe("2");
  });

  it("joins an event split across chunks, whatever the line endings", () => {
    const parser = new SseParser();
    expect(parser.push("id: 7\r")).toEqual([]);
    expect(parser.push("\nevent: step.started\r\ndata: {\"se")).toEqual([]);
    expect(parser.push('q":7}\r\n')).toEqual([]);
    expect(parser.push("\r\n")).toEqual([{ event: "step.started", data: '{"seq":7}', id: "7" }]);
  });

  it("joins multi-line data with newlines and defaults the event name", () => {
    const parser = new SseParser();
    expect(parser.push("data: one\ndata:two\n\n")).toEqual([{ event: "message", data: "one\ntwo", id: null }]);
  });

  it("drops a half-read event on reset but keeps the last id", () => {
    const parser = new SseParser();
    parser.push("id: 3\nevent: run.started\ndata: {}\n\nid: 4\nevent: message.delta\ndata: {");
    parser.reset();
    expect(parser.push("\n\n")).toEqual([]);
    expect(parser.lastEventId).toBe("3");
  });
});
