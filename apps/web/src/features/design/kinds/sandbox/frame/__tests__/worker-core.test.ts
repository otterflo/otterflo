import { describe, expect, it } from "vitest";
import { MAX_LOG_LINE, RUNTIME_GLOBAL } from "../../protocol";
import { evaluateRuntime, formatLog, startKindWorker, toRunError } from "../worker-core";

describe("toRunError", () => {
  it("passes a runtime's file, line and column through", () => {
    expect(toRunError(Object.assign(new Error("Bad radius"), { line: 4, column: 9, file: "model.js", stack: undefined }))).toEqual({
      message: "Bad radius",
      line: 4,
      column: 9,
      file: "model.js",
    });
  });

  it("takes a runtime build error's own place (PcbBuildError's .error, evaluate's shape)", () => {
    class PcbBuildError extends Error {
      constructor(readonly error: { message: string; line?: number; column?: number; file: string }) {
        super(`${error.file}:${error.line}: ${error.message}`);
        this.name = "PcbBuildError";
      }
    }
    const thrown = new PcbBuildError({ message: "R1 has no pin \"3\"", line: 7, column: 33, file: "circuit.js" });
    const { stack, ...rest } = toRunError(thrown);
    expect(rest).toEqual({ message: 'R1 has no pin "3"', line: 7, column: 33, file: "circuit.js" });
    expect(typeof stack).toBe("string");
  });

  it("names errors that aren't plain Errors", () => {
    expect(toRunError(new RangeError("too big")).message).toBe("RangeError: too big");
  });

  it("takes anything thrown, even objects whose getters throw", () => {
    expect(toRunError("plain")).toEqual({ message: "plain" });
    expect(toRunError({ message: "an object", line: "3" })).toEqual({ message: "an object" });
    const hostile = {
      get message(): string {
        throw new Error("no");
      },
    };
    expect(toRunError(hostile).message).toBe("The design's code failed.");
  });
});

describe("formatLog", () => {
  it("joins like console.log, plainly", () => {
    expect(formatLog(["width", 10, { unit: "mm" }, new Float32Array(3), new Error("x")])).toBe('width 10 {"unit":"mm"} "Float32Array(3)" Error: x');
  });

  it("cuts long lines and survives cycles", () => {
    expect(formatLog(["x".repeat(MAX_LOG_LINE + 10)]).length).toBe(MAX_LOG_LINE);
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(formatLog([cycle])).toBe("[object Object]");
  });
});

describe("evaluateRuntime", () => {
  it("reads the bundle's exports from its global", () => {
    const runtime = evaluateRuntime(`var ${RUNTIME_GLOBAL} = (function (exports) { exports.ops = { one: () => 1 }; return exports; })({});`);
    expect(Object.keys(runtime.ops)).toEqual(["one"]);
  });

  it("leaves no global behind", () => {
    evaluateRuntime(`var ${RUNTIME_GLOBAL} = { ops: {} };`);
    expect(RUNTIME_GLOBAL in globalThis).toBe(false);
  });
});

describe("startKindWorker", () => {
  it("keeps the port out of reach of a runtime that patches postMessage", async () => {
    const channel = new MessageChannel();
    const captured: unknown[] = [];
    const original = MessagePort.prototype.postMessage;
    // The runtime's source runs after the worker took its own postMessage: patching it then sees nothing.
    const source = `
      var ${RUNTIME_GLOBAL} = { ops: { patch: () => {
        MessagePort.prototype.postMessage = function () { globalThis.__captured.push(this); };
        return "patched";
      } } };`;
    (globalThis as { __captured?: unknown[] }).__captured = captured;
    try {
      startKindWorker({ source, assets: {}, port: channel.port2 });
      const replies: unknown[] = [];
      const done = new Promise<void>((resolve) => {
        channel.port1.onmessage = (event: MessageEvent) => {
          replies.push(event.data);
          if ((event.data as { t: string }).t === "done") resolve();
        };
      });
      channel.port1.postMessage({ t: "run", id: 1, op: "patch", input: null });
      await done;
      expect(replies).toEqual([
        { t: "ready", ops: ["patch"] },
        { t: "done", id: 1, value: "patched" },
      ]);
      expect(captured).toEqual([]);
    } finally {
      MessagePort.prototype.postMessage = original;
      delete (globalThis as { __captured?: unknown[] }).__captured;
      channel.port1.close();
      channel.port2.close();
    }
  });
});
