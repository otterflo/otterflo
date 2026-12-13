import { MAX_LOG_LINE, MAX_LOG_LINES, RUNTIME_GLOBAL, type RunErrorData, type WorkerMessage } from "../protocol";
import type { KindRuntime, RuntimeContext } from "../runtime-types";
import { transferablesIn } from "../transfer";

/*
 * The worker's side of the protocol (../protocol.ts): load the runtime from its source, then answer
 * runs over the port. worker-main.ts calls this inside the sandbox after lockDown(); the tests call
 * it in Node with a MessageChannel.
 *
 * Design code runs in this realm, so nothing it can reach may lead out: the port and the function
 * that posts to it are captured here, before the runtime's source is evaluated, and only closures
 * hold them. A runtime that replaces MessagePort.prototype.postMessage or Function.prototype.call
 * afterwards never sees the port.
 */

export interface WorkerStart {
  source: string;
  assets: Record<string, ArrayBuffer>;
  port: MessagePort;
}

export function startKindWorker({ source, assets, port }: WorkerStart): void {
  const post = MessagePort.prototype.postMessage.bind(port) as (message: WorkerMessage, transfer?: Transferable[]) => void;
  const keys = Object.keys;
  const hasOwn = Object.hasOwn;
  const frozenAssets = Object.freeze({ ...assets });
  // A result may hold an asset's bytes; moving them would leave later runs without the asset.
  const assetBuffers = new Set<ArrayBuffer>(Object.values(assets));

  let runtime: KindRuntime;
  try {
    runtime = evaluateRuntime(source);
  } catch (error) {
    post({ t: "fail", error: toRunError(error, "The design's runtime didn't load.") });
    return;
  }

  const ops = runtime.ops;
  port.onmessage = (event: MessageEvent) => {
    const message = event.data as { t?: unknown; id?: unknown; op?: unknown; input?: unknown } | null;
    if (!message || message.t !== "run" || typeof message.id !== "number" || typeof message.op !== "string") return;
    void run(message.id, message.op, message.input);
  };
  post({ t: "ready", ops: keys(ops) });

  async function run(id: number, op: string, input: unknown): Promise<void> {
    const fn = hasOwn(ops, op) ? ops[op] : undefined;
    if (typeof fn !== "function") {
      post({ t: "error", id, error: { message: `This runtime has no "${op}" operation. It has: ${keys(ops).join(", ") || "none"}.` } });
      return;
    }
    let lines = 0;
    let dropped = 0;
    const ctx: RuntimeContext = {
      log: (...args: unknown[]) => {
        if (lines >= MAX_LOG_LINES) {
          dropped++;
          return;
        }
        lines++;
        post({ t: "log", id, text: formatLog(args) });
      },
      assets: frozenAssets,
    };
    try {
      const value = await fn(input, ctx);
      if (dropped) post({ t: "log", id, text: `… ${dropped} more log ${dropped === 1 ? "line" : "lines"} not shown.` });
      send({ t: "done", id, value });
    } catch (error) {
      if (dropped) post({ t: "log", id, text: `… ${dropped} more log ${dropped === 1 ? "line" : "lines"} not shown.` });
      post({ t: "error", id, error: toRunError(error) });
    }
  }

  /** Moves the result's buffers; copies when one can't be moved, and says so when nothing can be sent. */
  function send(message: WorkerMessage & { t: "done" }): void {
    try {
      post(
        message,
        transferablesIn(message.value).filter((buffer) => !assetBuffers.has(buffer)),
      );
      return;
    } catch {
      // A buffer that can't be detached (a WebAssembly memory's): copy instead.
    }
    try {
      post(message);
    } catch (error) {
      post({ t: "error", id: message.id, error: { message: `The result couldn't be sent back: ${errorMessage(error)}` } });
    }
  }
}

/**
 * The runtime bundle is an IIFE that assigns its exports to `RUNTIME_GLOBAL`; evaluated as a
 * function body, that `var` stays local and is returned.
 */
export function evaluateRuntime(source: string): KindRuntime {
  const exported = new Function(`${source}\n;return typeof ${RUNTIME_GLOBAL} === "undefined" ? undefined : ${RUNTIME_GLOBAL};`)() as unknown;
  const ops = (exported as { ops?: unknown } | undefined)?.ops;
  if (typeof ops !== "object" || ops === null) throw new Error("The runtime exports no `ops`.");
  return { ops: ops as KindRuntime["ops"] };
}

/**
 * Whatever was thrown, as `{ message, line?, column?, file? }`: fields a runtime set pass through.
 * A runtime's own build error (`PcbBuildError`) carries them on `.error`, the shape `evaluate`
 * answers with: that one wins, message and place, so Open Code lands on its line.
 */
export function toRunError(error: unknown, fallback = "The design's code failed."): RunErrorData {
  try {
    if (typeof error === "object" && error !== null) {
      const inner = (error as { error?: unknown }).error;
      if (typeof inner === "object" && inner !== null && typeof (inner as { message?: unknown }).message === "string") {
        const built = toRunError(inner, fallback);
        const stack = (error as { stack?: unknown }).stack;
        if (!built.stack && typeof stack === "string") built.stack = stack.slice(0, 4000);
        return built;
      }
      const record = error as Record<string, unknown>;
      const result: RunErrorData = { message: typeof record.message === "string" && record.message ? record.message : String(error) || fallback };
      if (typeof record.name === "string" && record.name !== "Error" && typeof record.message === "string" && !result.message.startsWith(record.name)) {
        result.message = `${record.name}: ${result.message}`;
      }
      for (const key of ["line", "column"] as const) {
        const value = record[key];
        if (typeof value === "number" && Number.isFinite(value)) result[key] = value;
      }
      if (typeof record.file === "string") result.file = record.file;
      if (typeof record.stack === "string") result.stack = record.stack.slice(0, 4000);
      return result;
    }
    return { message: error === undefined ? fallback : String(error) };
  } catch {
    return { message: fallback };
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** console.log's joining, plain: strings as they are, everything else as short JSON. */
export function formatLog(args: unknown[]): string {
  const text = args.map(formatValue).join(" ");
  return text.length > MAX_LOG_LINE ? `${text.slice(0, MAX_LOG_LINE - 1)}…` : text;
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
  if (typeof value === "bigint" || typeof value === "symbol" || value === undefined) return String(value);
  try {
    return (
      JSON.stringify(value, (_key, item: unknown) => {
        if (ArrayBuffer.isView(item)) return `${item.constructor.name}(${(item as unknown as { length?: number }).length ?? item.byteLength})`;
        if (item instanceof ArrayBuffer) return `ArrayBuffer(${item.byteLength})`;
        if (typeof item === "bigint") return `${item}n`;
        return item;
      }) ?? String(value)
    );
  } catch {
    return String(value);
  }
}
