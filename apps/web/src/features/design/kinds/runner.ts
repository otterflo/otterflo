import type { KindRunner } from "./registry";

/*
 * Where KindView gets its design's runner: the sandbox (./sandbox: an opaque-origin iframe with no
 * network, one per open design). A design's code never runs in the app's own page.
 */
export { useKindRunner } from "./sandbox";

export function unavailableRunner(kind: string): KindRunner {
  return { run: () => Promise.reject(new Error(`This build has no sandbox for ${kind} designs yet.`)) };
}

/**
 * A runner whose ops run here, in the page: for the gallery and tests only, with made-up ops.
 * Never for a design's own code.
 */
export function fakeRunner(ops: Record<string, (input: unknown) => unknown | Promise<unknown>>): KindRunner {
  return {
    run: async <T,>(op: string, input: unknown) => {
      const fn = ops[op];
      if (!fn) throw new Error(`No op "${op}". Ops: ${Object.keys(ops).join(", ")}.`);
      return (await fn(input)) as T;
    },
  };
}
