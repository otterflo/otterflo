/*
 * The messages between the app, the sandbox frame and the worker inside it (docs/design.md, "The
 * sandbox"). Plain data only: every side treats what it receives as untrusted and checks its shape.
 *
 *   app ──hello?── frame            the frame says it is up (window message, to the app's origin)
 *   app ──init──▶ frame             the runtime's source, its assets and a MessagePort
 *   frame ──start──▶ worker         the same, the port moved on to the worker
 *   app ◀──ready / fail── worker    over the port: the runtime loaded, or why not
 *   app ──run──▶ worker             one op at a time, typed arrays transferred
 *   app ◀──log / done / error──     over the port, tagged with the run's id
 *   app ◀──fatal── frame            the worker could not start or died
 */

/** How long one run may take before the frame is torn down and the run rejects. */
export const RUN_LIMIT_MS = 20_000;
/** How long the frame and its runtime may take to start. */
export const START_LIMIT_MS = 20_000;
/** At most this many `ctx.log` lines per run reach the app; the rest are counted. */
export const MAX_LOG_LINES = 1000;
/** A longer log line is cut here. */
export const MAX_LOG_LINE = 2000;

/** The global the runtime bundle (an IIFE) assigns its exports to. */
export const RUNTIME_GLOBAL = "__otterfloKindRuntime";

/** The frame's document, served by the app itself (vite-plugins/kind-sandbox.ts). */
export const FRAME_FILE = "kind-sandbox.html";

const PREFIX = "otterflo:kind-sandbox:";
export const HELLO = `${PREFIX}hello`;
export const INIT = `${PREFIX}init`;
export const FATAL = `${PREFIX}fatal`;

/** A build or run error, as runtimes report them: the line and column are in `file`. */
export interface RunErrorData {
  message: string;
  line?: number;
  column?: number;
  file?: string;
  /** A short name for the kind of failure, such as `timeout` (set by the sandbox, not runtimes). */
  code?: string;
  stack?: string;
}

export interface InitMessage {
  type: typeof INIT;
  kind: string;
  source: string;
  assets: Record<string, ArrayBuffer>;
}

export interface FatalMessage {
  type: typeof FATAL;
  message: string;
}

/** The app to the worker, over the port. */
export interface RunMessage {
  t: "run";
  id: number;
  op: string;
  input: unknown;
}

/** The worker to the app, over the port. */
export type WorkerMessage =
  | { t: "ready"; ops: string[] }
  | { t: "fail"; error: RunErrorData }
  | { t: "log"; id: number; text: string }
  | { t: "done"; id: number; value: unknown }
  | { t: "error"; id: number; error: RunErrorData };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isInitMessage(value: unknown): value is InitMessage {
  return (
    isRecord(value) &&
    value.type === INIT &&
    typeof value.kind === "string" &&
    typeof value.source === "string" &&
    isRecord(value.assets) &&
    Object.values(value.assets).every((asset) => asset instanceof ArrayBuffer)
  );
}

/** The worker's messages as the app accepts them; anything else is dropped. */
export function readWorkerMessage(value: unknown): WorkerMessage | null {
  if (!isRecord(value) || typeof value.t !== "string") return null;
  switch (value.t) {
    case "ready":
      return { t: "ready", ops: Array.isArray(value.ops) ? value.ops.filter((op): op is string => typeof op === "string") : [] };
    case "fail":
      return { t: "fail", error: readRunError(value.error) };
    case "log":
      return typeof value.id === "number" && typeof value.text === "string" ? { t: "log", id: value.id, text: value.text.slice(0, MAX_LOG_LINE) } : null;
    case "done":
      return typeof value.id === "number" ? { t: "done", id: value.id, value: value.value } : null;
    case "error":
      return typeof value.id === "number" ? { t: "error", id: value.id, error: readRunError(value.error) } : null;
    default:
      return null;
  }
}

/** A run error's fields, whatever shape arrived: a message always, the rest when well typed. */
export function readRunError(value: unknown): RunErrorData {
  if (!isRecord(value)) return { message: typeof value === "string" && value ? value : "The design's code failed." };
  const error: RunErrorData = {
    message: typeof value.message === "string" && value.message ? value.message : "The design's code failed.",
  };
  if (typeof value.line === "number" && Number.isFinite(value.line)) error.line = value.line;
  if (typeof value.column === "number" && Number.isFinite(value.column)) error.column = value.column;
  if (typeof value.file === "string") error.file = value.file;
  if (typeof value.code === "string") error.code = value.code;
  if (typeof value.stack === "string") error.stack = value.stack.slice(0, 4000);
  return error;
}
