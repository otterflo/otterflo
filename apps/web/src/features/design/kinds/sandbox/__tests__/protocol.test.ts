import { describe, expect, it } from "vitest";
import { INIT, isInitMessage, MAX_LOG_LINE, readRunError, readWorkerMessage } from "../protocol";

describe("readWorkerMessage", () => {
  it("reads each message the worker sends", () => {
    expect(readWorkerMessage({ t: "ready", ops: ["evaluate", 3, "export"] })).toEqual({ t: "ready", ops: ["evaluate", "export"] });
    expect(readWorkerMessage({ t: "log", id: 2, text: "hi" })).toEqual({ t: "log", id: 2, text: "hi" });
    expect(readWorkerMessage({ t: "done", id: 2, value: { a: 1 } })).toEqual({ t: "done", id: 2, value: { a: 1 } });
    expect(readWorkerMessage({ t: "error", id: 2, error: { message: "x", line: 4 } })).toEqual({ t: "error", id: 2, error: { message: "x", line: 4 } });
    expect(readWorkerMessage({ t: "fail", error: "no ops" })).toEqual({ t: "fail", error: { message: "no ops" } });
  });

  it("drops anything else", () => {
    for (const junk of [null, undefined, "done", 4, {}, { t: "done" }, { t: "done", id: "1" }, { t: "log", id: 1 }, { t: "eval", id: 1 }]) {
      expect(readWorkerMessage(junk)).toBeNull();
    }
  });

  it("cuts long log lines", () => {
    const message = readWorkerMessage({ t: "log", id: 1, text: "x".repeat(MAX_LOG_LINE * 2) });
    expect(message?.t === "log" && message.text.length).toBe(MAX_LOG_LINE);
  });
});

describe("readRunError", () => {
  it("keeps the fields that are well typed", () => {
    expect(readRunError({ message: "Bad", line: 3, column: Number.NaN, file: "model.js", code: 7, extra: true })).toEqual({ message: "Bad", line: 3, file: "model.js" });
  });

  it("always has a message", () => {
    expect(readRunError(undefined).message).toBe("The design's code failed.");
    expect(readRunError({ message: "" }).message).toBe("The design's code failed.");
  });
});

describe("isInitMessage", () => {
  it("wants a kind, a source and assets made of bytes", () => {
    expect(isInitMessage({ type: INIT, kind: "cad", source: "var x", assets: { "k.wasm": new ArrayBuffer(2) } })).toBe(true);
    expect(isInitMessage({ type: INIT, kind: "cad", source: "var x", assets: { "k.wasm": "AGFzbQ==" } })).toBe(false);
    expect(isInitMessage({ type: INIT, kind: "cad", assets: {} })).toBe(false);
    expect(isInitMessage({ type: "other", kind: "cad", source: "", assets: {} })).toBe(false);
  });
});
