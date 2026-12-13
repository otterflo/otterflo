import {
  FATAL,
  HELLO,
  INIT,
  RUN_LIMIT_MS,
  START_LIMIT_MS,
  readWorkerMessage,
  type InitMessage,
  type RunErrorData,
  type RunMessage,
} from "./protocol";

/*
 * The app's side of one design's sandbox (docs/design.md, "The sandbox"): a hidden iframe, started
 * on the first run, that runs one op at a time. A run that takes longer than RUN_LIMIT_MS tears the
 * frame down (and the worker with it, wherever it is stuck) and rejects; the next run starts a new
 * frame. Everything that comes back is the design's own data: shapes are checked, nothing is
 * evaluated.
 */

/** Runs a kind's ops in that design's sandbox. */
export interface KindRunner {
  run<T>(op: string, input: unknown, transfer?: Transferable[]): Promise<T>;
}

/** One `ctx.log` line from a run. */
export interface KindLogLine {
  kind: string;
  op: string;
  text: string;
}

/** A failed run: the runtime's message, and where in which file when it said. */
export class KindRunError extends Error {
  readonly line?: number;
  readonly column?: number;
  readonly file?: string;
  /** `timeout`, `start`, `crashed`, `closed` or `unknown-kind` when the sandbox stopped the run; unset for the runtime's own errors. */
  readonly code?: string;
  /** The run's `ctx.log` lines before it failed. */
  readonly logs: string[];

  constructor(data: RunErrorData, logs: string[] = []) {
    super(data.message);
    this.name = "KindRunError";
    this.line = data.line;
    this.column = data.column;
    this.file = data.file;
    this.code = data.code;
    this.logs = logs;
    if (data.stack) this.stack = data.stack;
  }

  /** The error as plain data, `{ message, line?, column?, file? }`. */
  toJSON(): RunErrorData {
    const data: RunErrorData = { message: this.message };
    if (this.line !== undefined) data.line = this.line;
    if (this.column !== undefined) data.column = this.column;
    if (this.file !== undefined) data.file = this.file;
    if (this.code !== undefined) data.code = this.code;
    return data;
  }
}

/** What a sandbox needs to start: the runtime bundle's source and the kind's files. */
export interface LoadedRuntime {
  source: string;
  assets: Record<string, ArrayBuffer>;
}

/** The frame as the runner sees it; `openSandboxFrame` makes the real one. */
export interface SandboxFrame {
  post(message: InitMessage, transfer: Transferable[]): void;
  destroy(): void;
}

export interface SandboxFrameEvents {
  hello(): void;
  fatal(message: string): void;
}

export interface SandboxRunnerOptions {
  kind: string;
  load(): Promise<LoadedRuntime>;
  openFrame(events: SandboxFrameEvents): SandboxFrame;
  onLog?(line: KindLogLine): void;
  runLimitMs?: number;
  startLimitMs?: number;
}

interface Job {
  id: number;
  op: string;
  input: unknown;
  transfer: Transferable[];
  logs: string[];
  resolve(value: unknown): void;
  reject(error: KindRunError): void;
  timer?: ReturnType<typeof setTimeout>;
}

interface Session {
  frame: SandboxFrame;
  port: MessagePort;
  ready: Promise<void>;
  closed: boolean;
}

export function createSandboxRunner(options: SandboxRunnerOptions): { runner: KindRunner; dispose(): void } {
  const { kind } = options;
  const runLimitMs = options.runLimitMs ?? RUN_LIMIT_MS;
  const startLimitMs = options.startLimitMs ?? START_LIMIT_MS;
  const queue: Job[] = [];
  let current: Job | null = null;
  let session: Session | null = null;
  let disposed = false;
  let nextId = 1;

  const runner: KindRunner = {
    run<T>(op: string, input: unknown, transfer: Transferable[] = []): Promise<T> {
      if (disposed) return Promise.reject(closedError());
      return new Promise<T>((resolve, reject) => {
        queue.push({ id: nextId++, op, input, transfer, logs: [], resolve: resolve as (value: unknown) => void, reject });
        void pump();
      });
    },
  };

  async function pump(): Promise<void> {
    if (current || disposed) return;
    const job = queue.shift();
    if (!job) return;
    current = job;
    let active: Session;
    try {
      active = await ensureSession();
    } catch (error) {
      finish(job, () => job.reject(asRunError(error, job.logs)));
      return;
    }
    if (current !== job) return;
    job.timer = setTimeout(() => {
      endSession(active);
      finish(job, () =>
        job.reject(
          new KindRunError(
            { message: `The design took longer than ${seconds(runLimitMs)} to ${describe(job.op)} and was stopped. Look for a loop that never ends.`, code: "timeout" },
            job.logs,
          ),
        ),
      );
    }, runLimitMs);
    const message: RunMessage = { t: "run", id: job.id, op: job.op, input: job.input };
    try {
      active.port.postMessage(message, job.transfer);
    } catch (error) {
      finish(job, () => job.reject(new KindRunError({ message: `The input couldn't be sent to the sandbox: ${errorText(error)}` }, job.logs)));
    }
  }

  /** Ends `job` (if it is still the current one), then starts the next. */
  function finish(job: Job, settle: () => void): void {
    if (current !== job) return;
    clearTimeout(job.timer);
    current = null;
    settle();
    void pump();
  }

  function ensureSession(): Promise<Session> {
    const existing = session;
    if (existing && !existing.closed) return existing.ready.then(() => existing);
    const started = startSession();
    return started.ready.then(() => started);
  }

  function startSession(): Session {
    const channel = new MessageChannel();
    let resolveReady!: () => void;
    let rejectReady!: (error: KindRunError) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    ready.catch(() => undefined);
    let helloSeen = false;
    let startTimer: ReturnType<typeof setTimeout> | undefined;
    const loaded = options.load();

    const active: Session = {
      frame: { post: () => undefined, destroy: () => undefined },
      port: channel.port1,
      ready,
      closed: false,
    };
    session = active;

    const fail = (error: KindRunError) => {
      clearTimeout(startTimer);
      rejectReady(error);
      endSession(active);
    };

    startTimer = setTimeout(
      () => fail(new KindRunError({ message: `The design's sandbox didn't start within ${seconds(startLimitMs)}.`, code: "start" })),
      startLimitMs,
    );

    loaded.then(
      (runtime) => {
        if (active.closed) return;
        active.frame = options.openFrame({
          hello: () => {
            if (active.closed || helloSeen) return;
            helloSeen = true;
            const assets: Record<string, ArrayBuffer> = {};
            for (const [name, bytes] of Object.entries(runtime.assets)) assets[name] = bytes.slice(0);
            const init: InitMessage = { type: INIT, kind, source: runtime.source, assets };
            try {
              active.frame.post(init, [channel.port2, ...Object.values(assets)]);
            } catch (error) {
              fail(new KindRunError({ message: `The design's sandbox couldn't start: ${errorText(error)}`, code: "start" }));
            }
          },
          fatal: (message) => {
            if (active.closed) return;
            const error = new KindRunError({ message: `The design's sandbox stopped: ${message}`, code: "crashed" });
            fail(error);
            if (current) {
              const job = current;
              finish(job, () => job.reject(new KindRunError(error.toJSON(), job.logs)));
            }
          },
        });
      },
      (error: unknown) => fail(asRunError(error, [], "start")),
    );

    channel.port1.onmessage = (event: MessageEvent) => {
      if (active.closed) return;
      const message = readWorkerMessage(event.data);
      if (!message) return;
      switch (message.t) {
        case "ready":
          clearTimeout(startTimer);
          resolveReady();
          return;
        case "fail":
          fail(new KindRunError({ ...message.error, code: message.error.code ?? "start" }));
          return;
        case "log": {
          const job = current;
          if (!job || job.id !== message.id) return;
          job.logs.push(message.text);
          options.onLog?.({ kind, op: job.op, text: message.text });
          return;
        }
        case "done": {
          const job = current;
          if (!job || job.id !== message.id) return;
          finish(job, () => job.resolve(message.value));
          return;
        }
        case "error": {
          const job = current;
          if (!job || job.id !== message.id) return;
          finish(job, () => job.reject(new KindRunError(message.error, job.logs)));
          return;
        }
      }
    };
    return active;
  }

  function endSession(active: Session): void {
    if (active.closed) return;
    active.closed = true;
    active.port.onmessage = null;
    active.port.close();
    active.frame.destroy();
    if (session === active) session = null;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (session) endSession(session);
    const pending = current ? [current, ...queue] : [...queue];
    current = null;
    queue.length = 0;
    for (const job of pending) {
      clearTimeout(job.timer);
      job.reject(closedError(job.logs));
    }
  }

  return { runner, dispose };
}

function closedError(logs: string[] = []): KindRunError {
  return new KindRunError({ message: "This design's sandbox was closed.", code: "closed" }, logs);
}

function asRunError(error: unknown, logs: string[], code?: string): KindRunError {
  if (error instanceof KindRunError) return error;
  const own = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return new KindRunError({ message: errorText(error), code: typeof own === "string" ? own : code }, logs);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function seconds(ms: number): string {
  const value = ms / 1000;
  return value === 1 ? "1 second" : `${value} seconds`;
}

function describe(op: string): string {
  return op === "evaluate" ? "build" : op === "export" ? "export" : `run "${op}"`;
}
