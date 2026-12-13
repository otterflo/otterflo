import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RUNTIME_GLOBAL } from "../../src/features/design/kinds/sandbox/protocol.ts";
import { bundleClassicScript, buildFrameDocument } from "../kind-sandbox.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const sandbox = fileURLToPath(new URL("../../src/features/design/kinds/sandbox/", import.meta.url));

type Op = (input: unknown, ctx: { log(...args: unknown[]): void; assets: Record<string, ArrayBuffer> }) => unknown;

/** As the worker reads a bundle (frame/worker-core.ts, evaluateRuntime), without the DOM's types it needs. */
function opsOf(code: string): Record<string, Op> {
  return (new Function(`${code}\n;return ${RUNTIME_GLOBAL};`)() as { ops: Record<string, Op> }).ops;
}

describe("the sandbox frame's page", () => {
  it("inlines one classic script, pinned by its hash, with the worker's script inside it", async () => {
    const { code: html, files } = await buildFrameDocument({ root, minify: true });
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    const hash = createHash("sha256").update(script, "utf8").digest("base64");
    expect(html).toContain(`script-src 'sha256-${hash}' 'unsafe-eval' 'wasm-unsafe-eval'`);
    expect(script).not.toMatch(/\bimport\s*[({"']|\bexport\s/);
    // The worker's lockdown travels inside the frame's script, as text.
    expect(script).toContain("importScripts");
    expect(files.some((file) => file.endsWith("frame/frame-main.ts"))).toBe(true);
    expect(files.some((file) => file.endsWith("frame/worker-core.ts"))).toBe(true);
  }, 30_000);
});

describe("?kind-runtime bundles", () => {
  it("make one script whose global holds the runtime's ops, and the ops run", async () => {
    const { code } = await bundleClassicScript(`${sandbox}runtimes/test-runtime.ts`, { root, minify: false, globalName: RUNTIME_GLOBAL });
    expect(code).not.toMatch(/^\s*(import|export)\s/m);
    const ops = opsOf(code);
    expect(Object.keys(ops)).toEqual(expect.arrayContaining(["echo", "sum", "evaluate", "wasm", "spin"]));
    const log: string[] = [];
    const wasm = readFileSync(`${sandbox}runtimes/add.wasm`);
    const ctx = { log: (...args: unknown[]) => log.push(args.join(" ")), assets: { "add.wasm": wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) } };
    expect(await ops.evaluate({ code: "ctx.log('hi'); return 6 * 7;" }, ctx)).toBe(42);
    expect(log).toEqual(["hi"]);
    expect(await ops.wasm({ a: 2, b: 3 }, ctx)).toEqual({ sum: 5, bytes: 41 });
  }, 30_000);
});
