import { useEffect, useMemo, useRef, useState } from "react";
import type { BuildError } from "./code-view";
import type { KindDesign, KindRunner } from "./registry";

/*
 * The Code view's errors: the kind's `evaluate` op, run in the design's sandbox a moment after the
 * sources change, answers `{ ok: false, error }` for a model or circuit that doesn't build
 * (contracts: `CadResult`, `PcbResult`). A run that fails outright (stopped after 20 seconds, no
 * sandbox) shows as an error without a place.
 */

/** How long after the last keystroke the Code view builds. */
export const BUILD_DELAY_MS = 400;

/** The errors an `evaluate` answer holds. */
export function errorsOf(result: unknown): BuildError[] {
  if (!result || typeof result !== "object" || (result as { ok?: unknown }).ok !== false) return [];
  const error = (result as { error?: Partial<BuildError> }).error;
  if (!error || typeof error.message !== "string") return [{ message: "It doesn't build." }];
  return [{ message: error.message, file: error.file ?? null, line: error.line, column: error.column }];
}

/** The evaluate input: the kind's source files' text, by name (`{ files: { "model.js", "params.json" } }`). */
export function evaluateInput(files: KindDesign["files"], sourceFiles: readonly string[]): { files: Record<string, string> } {
  return { files: Object.fromEntries(sourceFiles.map((name) => [name, files[name]?.text ?? ""])) };
}

export function useBuildErrors(runner: KindRunner, files: KindDesign["files"], sourceFiles: readonly string[], enabled: boolean): { errors: BuildError[]; building: boolean } {
  const input = useMemo(() => evaluateInput(files, sourceFiles), [files, sourceFiles]);
  const key = JSON.stringify(input);
  const [state, setState] = useState<{ errors: BuildError[]; building: boolean }>({ errors: [], building: false });
  const runs = useRef(0);

  useEffect(() => {
    if (!enabled || sourceFiles.length === 0) return;
    const run = ++runs.current;
    const timer = setTimeout(() => {
      setState((current) => ({ ...current, building: true }));
      runner.run<unknown>("evaluate", input).then(
        (result) => run === runs.current && setState({ errors: errorsOf(result), building: false }),
        (error: unknown) => run === runs.current && setState({ errors: [{ message: error instanceof Error ? error.message : String(error) }], building: false }),
      );
    }, BUILD_DELAY_MS);
    return () => clearTimeout(timer);
    // `key` is the input's text.
  }, [runner, key, enabled]);

  return state;
}
