import { afterEach, describe, expect, it } from "vitest";
import { startKindWorker } from "../frame/worker-core";
import { MAX_LOG_LINES, RUNTIME_GLOBAL, type InitMessage } from "../protocol";
import { createSandboxRunner, KindRunError, type KindLogLine, type SandboxFrameEvents, type SandboxRunnerOptions } from "../runner";

/*
 * The runner's protocol against the real worker code (frame/worker-core.ts), in this process: a
 * fake frame starts the worker on the port the runner hands it, as frame-main.ts does in the
 * browser. apps/web/test/sandbox/run.mjs drives the same code in Chrome, where a loop that never
 * ends is really stopped.
 */

const RUNTIME = `var ${RUNTIME_GLOBAL} = (function () {
  return { ops: {
    echo: (input) => input,
    sum: ({ values }) => ({ total: values.reduce((a, b) => a + b, 0), doubled: values.map((v) => v * 2) }),
    log: ({ lines }, ctx) => { for (let i = 1; i <= lines; i++) ctx.log("line", i, { of: lines }); return lines; },
    fail: () => { throw Object.assign(new Error("Wall too thin"), { line: 3, column: 7, file: "model.js" }); },
    logThenFail: (_, ctx) => { ctx.log("before"); throw new TypeError("bad"); },
    hang: () => new Promise(() => {}),
    asset: (_, ctx) => ({ bytes: ctx.assets["kernel.wasm"].byteLength, first: new Uint8Array(ctx.assets["kernel.wasm"])[0] }),
    assetBack: (_, ctx) => ({ view: new Uint8Array(ctx.assets["kernel.wasm"]) }),
    slow: ({ ms, value }) => new Promise((resolve) => setTimeout(() => resolve(value), ms)),
  } };
})();`;

interface Harness {
  options: SandboxRunnerOptions;
  frames: { destroyed: boolean }[];
  logs: KindLogLine[];
}

const sandboxes: { dispose(): void }[] = [];

afterEach(() => {
  for (const sandbox of sandboxes.splice(0)) sandbox.dispose();
});

function harness(overrides: Partial<SandboxRunnerOptions> & { source?: string; hello?: boolean; assets?: Record<string, ArrayBuffer> } = {}): Harness {
  const frames: { destroyed: boolean }[] = [];
  const logs: KindLogLine[] = [];
  const options: SandboxRunnerOptions = {
    kind: "test",
    load: async () => ({ source: overrides.source ?? RUNTIME, assets: overrides.assets ?? {} }),
    openFrame: (events: SandboxFrameEvents) => {
      const frame = { destroyed: false };
      frames.push(frame);
      if (overrides.hello !== false) setTimeout(() => events.hello(), 0);
      return {
        post: (message: InitMessage, transfer: Transferable[]) => {
          const port = transfer[0] as MessagePort;
          startKindWorker({ source: message.source, assets: message.assets, port });
        },
        destroy: () => {
          frame.destroyed = true;
        },
      };
    },
    onLog: (line) => logs.push(line),
    ...overrides,
  };
  return { options, frames, logs };
}

function start(h: Harness) {
  const sandbox = createSandboxRunner(h.options);
  sandboxes.push(sandbox);
  return sandbox;
}

async function rejection(promise: Promise<unknown>): Promise<KindRunError> {
  const error = await promise.then(
    () => null,
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(KindRunError);
  return error as KindRunError;
}

describe("createSandboxRunner", () => {
  it("starts one frame on the first run and answers runs by id, in order", async () => {
    const h = harness();
    const { runner } = start(h);
    expect(h.frames).toHaveLength(0);
    const [slow, fast, again] = await Promise.all([
      runner.run("slow", { ms: 20, value: "first" }),
      runner.run("echo", { b: 2 }),
      runner.run("echo", [1, "two"]),
    ]);
    expect(slow).toBe("first");
    expect(fast).toEqual({ b: 2 });
    expect(again).toEqual([1, "two"]);
    expect(h.frames).toHaveLength(1);
  });

  it("moves typed arrays in when asked, and gets typed arrays back", async () => {
    const { runner } = start(harness());
    const values = new Float32Array([1, 2, 3]);
    const result = await runner.run<{ total: number; doubled: Float32Array }>("sum", { values }, [values.buffer]);
    expect(values.byteLength).toBe(0);
    expect(result.total).toBe(6);
    expect(result.doubled).toBeInstanceOf(Float32Array);
    expect(Array.from(result.doubled)).toEqual([2, 4, 6]);
  });

  it("passes a runtime's error through with its file, line and column, and the logs before it", async () => {
    const { runner } = start(harness());
    const error = await rejection(runner.run("fail", {}));
    expect(error.toJSON()).toEqual({ message: "Wall too thin", line: 3, column: 7, file: "model.js" });
    const typed = await rejection(runner.run("logThenFail", {}));
    expect(typed.message).toBe("TypeError: bad");
    expect(typed.logs).toEqual(["before"]);
  });

  it("forwards ctx.log lines as they come, and caps them per run", async () => {
    const h = harness();
    const { runner } = start(h);
    await runner.run("log", { lines: 2 });
    expect(h.logs).toEqual([
      { kind: "test", op: "log", text: 'line 1 {"of":2}' },
      { kind: "test", op: "log", text: 'line 2 {"of":2}' },
    ]);
    h.logs.length = 0;
    await runner.run("log", { lines: MAX_LOG_LINES + 5 });
    expect(h.logs).toHaveLength(MAX_LOG_LINES + 1);
    expect(h.logs.at(-1)?.text).toBe("… 5 more log lines not shown.");
  });

  it("says which ops exist when asked for another", async () => {
    const { runner } = start(harness());
    const error = await rejection(runner.run("route", {}));
    expect(error.message).toMatch(/no "route" operation\. It has: echo, sum/);
  });

  it("hands the kind's assets in as copies, so the app keeps its own", async () => {
    const kernel = new Uint8Array([7, 1, 2, 3]).buffer;
    const { runner } = start(harness({ assets: { "kernel.wasm": kernel } }));
    expect(await runner.run("asset", {})).toEqual({ bytes: 4, first: 7 });
    expect(kernel.byteLength).toBe(4);
    // An asset handed back in a result is copied, not moved, so the next run still has it.
    const back = await runner.run<{ view: Uint8Array }>("assetBack", {});
    expect(Array.from(back.view)).toEqual([7, 1, 2, 3]);
    expect(await runner.run("asset", {})).toEqual({ bytes: 4, first: 7 });
  });

  it("stops a run that takes too long, tears the frame down, and starts a new one for the next run", async () => {
    const h = harness({ runLimitMs: 60 });
    const { runner } = start(h);
    const queued = runner.run("echo", "after");
    const stopped = runner.run("hang", {});
    // `echo` went first; `hang` is the one stopped, and the run queued after it still answers.
    const next = runner.run("echo", "next");
    expect(await queued).toBe("after");
    const error = await rejection(stopped);
    expect(error.code).toBe("timeout");
    expect(error.message).toMatch(/longer than 0\.06 seconds to run "hang" and was stopped/);
    expect(h.frames[0].destroyed).toBe(true);
    expect(await next).toBe("next");
    expect(h.frames).toHaveLength(2);
    expect(h.frames[1].destroyed).toBe(false);
  });

  it("rejects when the runtime doesn't load, and tries again on the next run", async () => {
    const h = harness({ source: "throw new SyntaxError('Unexpected token')" });
    const { runner } = start(h);
    const error = await rejection(runner.run("echo", 1));
    expect(error.code).toBe("start");
    expect(error.message).toBe("SyntaxError: Unexpected token");
    await rejection(runner.run("echo", 1));
    expect(h.frames).toHaveLength(2);
    expect(h.frames.every((frame) => frame.destroyed)).toBe(true);
  });

  it("rejects a runtime with no ops", async () => {
    const { runner } = start(harness({ source: `var ${RUNTIME_GLOBAL} = {};` }));
    expect((await rejection(runner.run("echo", 1))).message).toBe("The runtime exports no `ops`.");
  });

  it("keeps the loader's error code (a kind this build can't run)", async () => {
    const h = harness({ load: async () => Promise.reject(Object.assign(new Error("This build of Otterflo can't run gears designs."), { code: "unknown-kind" })) });
    const error = await rejection(start(h).runner.run("evaluate", {}));
    expect(error.code).toBe("unknown-kind");
    expect(h.frames).toHaveLength(0);
  });

  it("gives up on a frame that never starts", async () => {
    const h = harness({ hello: false, startLimitMs: 40 });
    const error = await rejection(start(h).runner.run("echo", 1));
    expect(error.code).toBe("start");
    expect(error.message).toMatch(/didn't start within 0\.04 seconds/);
    expect(h.frames[0].destroyed).toBe(true);
  });

  it("rejects the current run when the frame reports its worker died", async () => {
    let fatal: ((message: string) => void) | null = null;
    const h = harness();
    const open = h.options.openFrame;
    h.options.openFrame = (events) => {
      fatal = events.fatal;
      return open(events);
    };
    const { runner } = start(h);
    await runner.run("echo", 1);
    const hanging = runner.run("hang", {});
    await new Promise((resolve) => setTimeout(resolve, 10));
    fatal!("out of memory");
    const error = await rejection(hanging);
    expect(error.code).toBe("crashed");
    expect(error.message).toBe("The design's sandbox stopped: out of memory");
    expect(await runner.run("echo", 2)).toBe(2);
  });

  it("dispose removes the frame and rejects what is running, waiting, or asked later", async () => {
    const h = harness();
    const sandbox = start(h);
    await sandbox.runner.run("echo", 1);
    const running = sandbox.runner.run("hang", {});
    const waiting = sandbox.runner.run("echo", 2);
    await new Promise((resolve) => setTimeout(resolve, 10));
    sandbox.dispose();
    expect((await rejection(running)).code).toBe("closed");
    expect((await rejection(waiting)).code).toBe("closed");
    expect((await rejection(sandbox.runner.run("echo", 3))).code).toBe("closed");
    expect(h.frames[0].destroyed).toBe(true);
  });

  it("drops messages that don't fit the protocol", async () => {
    let port: MessagePort | null = null;
    const h = harness();
    h.options.openFrame = (events) => {
      setTimeout(() => events.hello(), 0);
      return {
        post: (_message, transfer) => {
          port = transfer[0] as MessagePort;
          port.onmessage = (event: MessageEvent) => {
            const run = event.data as { id: number };
            port!.postMessage("junk");
            port!.postMessage({ t: "done", id: "1", value: "wrong id type" });
            port!.postMessage({ t: "done", id: run.id + 100, value: "someone else's" });
            port!.postMessage({ t: "done", id: run.id, value: "mine" });
          };
          port.postMessage({ t: "ready", ops: ["echo"] });
        },
        destroy: () => undefined,
      };
    };
    expect(await start(h).runner.run("echo", 1)).toBe("mine");
  });
});
