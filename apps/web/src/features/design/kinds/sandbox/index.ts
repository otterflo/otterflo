import { useEffect, useMemo, useRef } from "react";
import { createSandboxRunner, type KindLogLine, type KindRunner } from "./runner";
import { loadKindRuntime } from "./runtimes";
import { openSandboxFrame } from "./sandbox-frame";

/*
 * The sandbox where a CAD model's or circuit board's code runs (docs/design.md, "The sandbox"): an
 * opaque-origin iframe served by the app, with a policy that blocks all network, and a worker in it
 * that runs the kind's runtime. Code from a design never runs in the app's own page.
 */

export { KindRunError, type KindLogLine, type KindRunner } from "./runner";
export { registerKindRuntime, hasKindRuntime, type KindRuntimeEntry } from "./runtimes";
export type { KindRuntime, RuntimeContext, RuntimeOp } from "./runtime-types";
export { RUN_LIMIT_MS, type RunErrorData } from "./protocol";

export interface KindRunnerOptions {
  /** More files for `ctx.assets`, by name; they win over the kind's registered assets. */
  assets?: Record<string, ArrayBuffer>;
  /** Each `ctx.log` line as it arrives. Default: `console.debug`. */
  onLog?(line: KindLogLine): void;
}

/**
 * A new sandbox for one open design of `kind`. Nothing starts until the first run; `dispose`
 * removes the frame and rejects whatever is still waiting.
 */
export function createKindRunner(kind: string, options: KindRunnerOptions = {}): { runner: KindRunner; dispose(): void } {
  return createSandboxRunner({
    kind,
    load: () => loadKindRuntime(kind, options.assets),
    openFrame: (events) => openSandboxFrame(events),
    onLog: options.onLog ?? ((line) => console.debug(`[${line.kind} ${line.op}]`, line.text)),
  });
}

/**
 * One sandbox per open design: the same runner for the component's life (and its `kind`), its
 * frame made on the first run and removed on unmount. Options are read when the frame is made.
 */
export function useKindRunner(kind: string, options?: KindRunnerOptions): KindRunner {
  const sandbox = useRef<{ runner: KindRunner; dispose(): void } | null>(null);
  const latestOptions = useRef(options);
  latestOptions.current = options;

  const runner = useMemo<KindRunner>(
    () => ({
      run<T>(op: string, input: unknown, transfer?: Transferable[]): Promise<T> {
        sandbox.current ??= createKindRunner(kind, latestOptions.current);
        return sandbox.current.runner.run<T>(op, input, transfer);
      },
    }),
    [kind],
  );

  useEffect(
    () => () => {
      sandbox.current?.dispose();
      sandbox.current = null;
    },
    [kind],
  );

  return runner;
}
