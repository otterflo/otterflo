/*
 * What a kind's runtime looks like to the sandbox (cad-pcb contracts, "Running a model or
 * circuit"). `@otterflo/cad/runtime` and `@otterflo/pcb/runtime` export the same shape; they keep
 * their own copy of these types so they don't depend on the web app.
 */

/** What every op gets beside its input. */
export interface RuntimeContext {
  /** A line for the app's log (`onLog`), joined with spaces like console.log. At most 1,000 per run. */
  log(...args: unknown[]): void;
  /** The kind's files, such as a kernel's `.wasm` bytes, by name. Shared by every run: don't detach them. */
  assets: Readonly<Record<string, ArrayBuffer>>;
}

export type RuntimeOp = (input: any, ctx: RuntimeContext) => unknown | Promise<unknown>;

/** A runtime module: `export const ops = { evaluate, export, … }`. */
export interface KindRuntime {
  ops: Record<string, RuntimeOp>;
}
