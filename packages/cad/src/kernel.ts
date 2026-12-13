import * as kernelModule from "manifold-3d";
import type { ManifoldToplevel } from "manifold-3d";

export type Kernel = ManifoldToplevel;

// The module's factory is its default export, which its type declarations leave out.
const createKernel = (
  kernelModule as unknown as {
    default: (options: { wasmBinary?: ArrayBuffer | Uint8Array; locateFile?: (file: string) => string }) => Promise<Kernel>;
  }
).default;

export { KERNEL_WASM } from "./constants.js";

let loading: Promise<Kernel> | null = null;

/**
 * Drops the loaded kernel, so the next build loads a fresh one. After the kernel aborts (it ran
 * out of memory, or hit a state it can't recover from) every later call would fail.
 */
export function resetKernel(): void {
  loading = null;
}

/** True for an error that leaves the kernel unusable. */
export function isKernelFailure(err: unknown): boolean {
  const RuntimeError = (globalThis as { WebAssembly?: { RuntimeError?: abstract new (...args: never[]) => Error } }).WebAssembly?.RuntimeError;
  if (RuntimeError && err instanceof RuntimeError) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /\bAborted\(|\bunreachable\b|out of memory|memory access out of bounds/i.test(message);
}

/**
 * The geometry kernel, loaded once per process or sandbox. Pass its bytes where the module can't
 * fetch them itself (the browser sandbox blocks all network); without them it reads its .wasm from
 * beside its own script (Node, and the bundled CLI where the file sits next to cli.js).
 */
export function loadKernel(wasm?: ArrayBuffer | Uint8Array): Promise<Kernel> {
  if (!loading) {
    loading = (async () => {
      // With the bytes in hand, `locateFile` keeps the module from working out its .wasm's address
      // from its own script's (`new URL(…, import.meta.url)`), which throws in the browser sandbox's
      // worker: its base is an opaque-origin blob: URL. It never fetches that name.
      const kernel = await createKernel(wasm ? { wasmBinary: wasm, locateFile: (file) => file } : {});
      kernel.setup();
      // Round holes and bosses read as round: a segment at most every 5 degrees, and none
      // shorter than 0.6 mm, so small holes stay light.
      kernel.setMinCircularAngle(5);
      kernel.setMinCircularEdgeLength(0.6);
      return kernel;
    })();
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}
