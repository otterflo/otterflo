import { KERNEL_WASM, ops, type RuntimeContext } from "@otterflo/cad/runtime";
import { kernelWasmUrl } from "@otterflo/cad/wasm-url";
import type { KindRunner } from "../registry";

/*
 * Development only (the `/dev/cad` gallery): the CAD runtime called in-process instead of in the
 * design sandbox, on our own sample models. The app proper runs model code only in the sandbox.
 */

let kernel: Promise<ArrayBuffer> | null = null;

function kernelBytes(): Promise<ArrayBuffer> {
  kernel ??= fetch(kernelWasmUrl).then((response) => {
    if (!response.ok) throw new Error(`The geometry kernel didn't load (${response.status}).`);
    return response.arrayBuffer();
  });
  kernel.catch(() => {
    kernel = null;
  });
  return kernel;
}

export function inProcessRunner(options: { delayMs?: number } = {}): KindRunner {
  return {
    async run<T>(op: string, input: unknown): Promise<T> {
      if (!(op in ops)) throw new Error(`The CAD runtime has no "${op}".`);
      const run = ops[op as keyof typeof ops] as (input: unknown, ctx: RuntimeContext) => Promise<unknown>;
      const assets = { [KERNEL_WASM]: await kernelBytes() };
      if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      return (await run(input, { log: () => undefined, assets })) as T;
    },
  };
}

/** A runner that never answers, for the loading state. */
export const pendingRunner: KindRunner = {
  run: () => new Promise(() => undefined),
};
