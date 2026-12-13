import type { LoadedRuntime } from "./runner";

/*
 * Which runtime each kind of design runs in its sandbox. A runtime is a module exporting
 * `ops` (./runtime-types.ts); importing it with the `?kind-runtime` suffix gives its source bundled
 * into one classic script (vite-plugins/kind-sandbox.ts), which is all the sandbox receives. The
 * app never runs a runtime itself.
 */

export interface KindRuntimeEntry {
  /** The runtime bundled into one script: `() => import("<module>?kind-runtime")`. */
  source(): Promise<{ default: string }>;
  /**
   * Files the runtime reads from `ctx.assets`, fetched from the app's own origin once per page and
   * shared by every design of the kind: `{ "manifold.wasm": () => import("<file>.wasm?url") }`.
   */
  assets?: Record<string, () => Promise<{ default: string }>>;
}

const kindRuntimes: Record<string, KindRuntimeEntry> = {
  // A tiny runtime for the sandbox's own gallery and checks (/dev/design-sandbox).
  test: {
    source: () => import("./runtimes/test-runtime?kind-runtime"),
    // `no-inline`: a file of its own, never a data: URL, which the app's policy won't fetch.
    assets: { "add.wasm": () => import("./runtimes/add.wasm?url&no-inline") },
  },
  // CAD models: the geometry kernel's .wasm (well over the inline limit) is fetched by the app and
  // handed in as `ctx.assets["manifold.wasm"]` (KERNEL_WASM).
  cad: {
    source: () => import("@otterflo/cad/runtime?kind-runtime"),
    assets: { "manifold.wasm": () => import("@otterflo/cad/wasm-url").then((module) => ({ default: module.kernelWasmUrl })) },
  },
  // Circuit boards: plain TypeScript, no assets.
  pcb: { source: () => import("@otterflo/pcb/runtime?kind-runtime") },
};

/** Adds or replaces a kind's runtime (for a kind registered outside this list). */
export function registerKindRuntime(kind: string, entry: KindRuntimeEntry): void {
  kindRuntimes[kind] = entry;
  sources.delete(kind);
}

export function hasKindRuntime(kind: string): boolean {
  return Object.hasOwn(kindRuntimes, kind);
}

const sources = new Map<string, Promise<string>>();
const files = new Map<string, Promise<ArrayBuffer>>();

/** The kind's runtime source and its assets, fetched once per page; `extra` assets win by name. */
export async function loadKindRuntime(kind: string, extra: Record<string, ArrayBuffer> = {}): Promise<LoadedRuntime> {
  const entry = hasKindRuntime(kind) ? kindRuntimes[kind] : undefined;
  if (!entry) throw Object.assign(new Error(`This build of Otterflo can't run ${kind} designs.`), { code: "unknown-kind" });
  let source = sources.get(kind);
  if (!source) {
    source = entry.source().then((module) => module.default);
    sources.set(kind, source);
    source.catch(() => sources.delete(kind));
  }
  const assets: Record<string, ArrayBuffer> = {};
  await Promise.all(
    Object.entries(entry.assets ?? {})
      .filter(([name]) => !Object.hasOwn(extra, name))
      .map(async ([name, url]) => {
        assets[name] = await fetchAsset((await url()).default);
      }),
  );
  return { source: await source, assets: { ...assets, ...extra } };
}

function fetchAsset(url: string): Promise<ArrayBuffer> {
  let bytes = files.get(url);
  if (!bytes) {
    bytes = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`Couldn't load ${url} for the design's sandbox (${response.status}).`);
      return response.arrayBuffer();
    });
    files.set(url, bytes);
    bytes.catch(() => files.delete(url));
  }
  return bytes;
}
