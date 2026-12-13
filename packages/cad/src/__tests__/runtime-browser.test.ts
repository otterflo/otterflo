import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { ops } from "../runtime.js";
import { starterFiles } from "../starter.js";

/*
 * The runtime runs in the design sandbox's worker, bundled into one classic script: nothing on its
 * paths may need node. Bundled here for a browser, then run in a realm with a worker's globals and
 * none of node's (no process, Buffer or require).
 */

const src = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(src, "..", "package.json"));
const NODE_BUILT_IN = /^node:|^(assert|buffer|child_process|crypto|events|fs|http|https|module|net|os|path|process|stream|url|util|vm|worker_threads|zlib)(\/.*)?$/;

type PreviewOp = (input: unknown, ctx: unknown) => Promise<{ png: Uint8Array; width: number; height: number }>;

async function bundleForBrowser(): Promise<{ code: string; builtIns: string[] }> {
  const builtIns: string[] = [];
  const result = await build({
    entryPoints: [join(src, "runtime.ts")],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "__otterfloKindRuntime",
    target: "es2022",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "node-built-ins",
        setup(b) {
          b.onResolve({ filter: NODE_BUILT_IN }, (args) => {
            builtIns.push(`${args.path} from ${relative(src, args.importer).replaceAll("\\", "/")}`);
            return { path: args.path, external: true };
          });
        },
      },
    ],
  });
  return { code: result.outputFiles[0]!.text, builtIns };
}

describe("the runtime in a browser worker", () => {
  it("bundles with no node built-in but the kernel's own, and draws the same preview without node", async () => {
    const { code, builtIns } = await bundleForBrowser();
    // The kernel's generated loader names node:module behind its own check for node; nothing else does.
    expect(builtIns).toHaveLength(1);
    expect(builtIns[0]).toMatch(/^node:module from .*manifold-3d\/manifold\.js$/);

    class WorkerGlobalScope {}
    const realm = vm.createContext({ CompressionStream, TextDecoder, TextEncoder, console, setTimeout, clearTimeout, queueMicrotask, performance, WorkerGlobalScope });
    vm.runInContext(`${code}\n;globalThis.runtime = __otterfloKindRuntime;`, realm);
    expect(vm.runInContext("[typeof process, typeof Buffer, typeof require, typeof fetch].join()", realm)).toBe("undefined,undefined,undefined,undefined");

    const wasm = readFileSync(require.resolve("manifold-3d/manifold.wasm"));
    const assets = { "manifold.wasm": wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) };
    const preview = (realm.runtime as { ops: { preview: PreviewOp } }).ops.preview;
    const files = starterFiles("Enclosure");
    const there = await preview({ files }, { log: () => undefined, assets });
    expect([there.width, there.height]).toEqual([640, 400]);
    expect(new Uint8Array(there.png)).toEqual((await ops.preview({ files })).png);

    // A model that doesn't build: the same fields, out of the realm.
    const failed = await preview({ files: { "model.js": "export default ({ cad }) => cad.box({ width: 1 });\n" } }, { log: () => undefined, assets }).then(
      () => null,
      (err: Record<string, unknown>) => ({ name: err.name, message: err.message, file: err.file, line: err.line, column: err.column }),
    );
    expect(failed).toEqual({ name: "Error", message: 'box: unknown argument "width". Allowed: size, center, radius, edges.', file: "model.js", line: 1, column: 33 });
  });
});
