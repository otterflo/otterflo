import type { RuntimeContext, RuntimeOp } from "../runtime-types";

/*
 * The sandbox's own runtime, for its gallery (/dev/design-sandbox) and checks: the same shape as
 * `@otterflo/cad/runtime` and `@otterflo/pcb/runtime`, with ops that exercise each part of the
 * protocol. `add.wasm` (beside this file) is a 41-byte module exporting `add(a, b)`, fetched by the
 * app from its own origin like the CAD kernel's.
 */

let kept: Float32Array | null = null;

/** `async function` bodies, so design code can await. */
const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...args: string[]) => (ctx: RuntimeContext) => Promise<unknown>;

/** Text → a function, as CAD and PCB runtimes turn a model or circuit into one. Lines count from the code's first. */
function compile(code: string): (ctx: RuntimeContext) => unknown {
  if (/^\s*import\s/m.test(code)) throw Object.assign(new Error("Designs can't use import: everything comes from the API they're given."), { file: "code.js" });
  try {
    return new AsyncFunction("ctx", code);
  } catch (error) {
    throw withPlace(error);
  }
}

/** The line and column of the first frame in the compiled code (V8 numbers it after two header lines). */
function withPlace(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  const match = /<anonymous>:(\d+):(\d+)/.exec(error.stack ?? "");
  const place: { file: string; line?: number; column?: number } = { file: "code.js" };
  if (match) {
    place.line = Math.max(1, Number(match[1]) - 2);
    place.column = Number(match[2]);
  }
  return Object.assign(error, place);
}

export const ops: Record<string, RuntimeOp> = {
  echo: (input: unknown) => input,

  /** Typed arrays both ways: the input's buffer arrives moved, the result's leaves moved. */
  sum: ({ values }: { values: Float32Array }) => {
    let total = 0;
    for (const value of values) total += value;
    const doubled = values.map((value) => value * 2);
    kept = doubled;
    return { total, length: values.length, doubled };
  },

  /** Whether the last `sum` result's buffer left this worker (moved, so now empty here). */
  wasMoved: () => kept !== null && kept.byteLength === 0,

  log: ({ lines }: { lines: number }, ctx: RuntimeContext) => {
    for (let index = 1; index <= lines; index++) ctx.log("line", index, { of: lines });
    return lines;
  },

  fail: ({ message, line, column }: { message: string; line?: number; column?: number }) => {
    throw Object.assign(new Error(message), { line, column, file: "model.js" });
  },

  /** Runs `code` as an async function body with `ctx`; what it returns is the result. */
  evaluate: async ({ code }: { code: string }, ctx: RuntimeContext) => {
    const fn = compile(code);
    try {
      return await fn(ctx);
    } catch (error) {
      throw withPlace(error);
    }
  },

  /** A WebAssembly module from bytes the app handed in. */
  wasm: async ({ a, b }: { a: number; b: number }, ctx: RuntimeContext) => {
    const bytes = ctx.assets["add.wasm"];
    if (!bytes) throw new Error("No add.wasm in this sandbox's assets.");
    const { instance } = await WebAssembly.instantiate(bytes);
    return { sum: (instance.exports.add as (a: number, b: number) => number)(a, b), bytes: bytes.byteLength };
  },

  /** Never returns: the sandbox stops it after 20 seconds. */
  spin: () => {
    for (;;) {
      // A model stuck in a loop.
    }
  },
};
