import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { build, type Alias, type Plugin } from "vite";
import { FRAME_HEADERS, frameDocument } from "../src/features/design/kinds/sandbox/frame-document.ts";
import { FRAME_FILE, RUNTIME_GLOBAL } from "../src/features/design/kinds/sandbox/protocol.ts";

/*
 * The design sandbox's build (docs/design.md, "The sandbox"; src/features/design/kinds/sandbox).
 *
 * Why this shape: design code must run in an opaque-origin frame with its own policy, and that
 * frame has to work the same under `vite dev`, a production build, the Docker stack's nginx and
 * the desktop app's web view.
 *  - A `srcdoc` or blob: frame inherits the app's own Content-Security-Policy, which (rightly)
 *    allows no eval, no WebAssembly compile and no inline script. So the frame is a real page,
 *    /kind-sandbox.html, served by the app with a policy of its own.
 *  - An opaque-origin page can't load the app's module scripts (they are CORS requests from
 *    origin "null"), and `vite dev` serves ES modules with imports that can't be evaluated as one
 *    piece. So everything that runs inside is bundled here into classic scripts: the frame's own
 *    script is inlined in the page (pinned by its hash); the worker's is embedded in it as text;
 *    each kind's runtime is bundled on demand into one IIFE whose source the app imports as a string
 *    (`import("<module>?kind-runtime")`, its own chunk) and posts into the frame.
 * Nothing inside the frame is ever fetched from a URL but the page itself.
 */

const QUERY = "?kind-runtime";
const sandboxDir = fileURLToPath(new URL("../src/features/design/kinds/sandbox/", import.meta.url));
const frameEntry = `${sandboxDir}frame/frame-main.ts`;
const workerEntry = `${sandboxDir}frame/worker-main.ts`;

export interface BundleOptions {
  root: string;
  alias?: Alias[];
  minify: boolean;
  define?: Record<string, string>;
  /** Assign the entry's exports to this global (an IIFE); without it, the entry just runs. */
  globalName?: string;
}

export interface Bundle {
  code: string;
  /** Every file that went in, for watching. */
  files: string[];
}

/** `entry` and everything it imports as one classic script, for a page or worker with no module loading. */
export async function bundleClassicScript(entry: string, options: BundleOptions): Promise<Bundle> {
  const result = await build({
    configFile: false,
    envDir: false,
    root: options.root,
    publicDir: false,
    logLevel: "warn",
    mode: "production",
    resolve: { alias: options.alias ?? [] },
    define: { "process.env.NODE_ENV": JSON.stringify("production"), ...options.define },
    build: {
      write: false,
      minify: options.minify,
      sourcemap: false,
      target: "es2022",
      emptyOutDir: false,
      copyPublicDir: false,
      reportCompressedSize: false,
      modulePreload: false,
      lib: { entry, formats: ["iife"], name: options.globalName ?? "__otterfloKindSandbox", fileName: () => "bundle.js" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as { output: { type: string; code?: string; isEntry?: boolean; moduleIds?: string[] }[] }[];
  const chunk = outputs.flatMap((output) => output.output).find((item) => item.type === "chunk" && item.isEntry);
  if (!chunk?.code) throw new Error(`Bundling ${entry} for the design sandbox gave no script.`);
  return { code: chunk.code, files: (chunk.moduleIds ?? []).filter((id) => !id.startsWith("\0") && !id.includes("?")) };
}

/** The frame's page: its script (with the worker's embedded) bundled, inlined and hashed into the page's policy. */
export async function buildFrameDocument(options: Omit<BundleOptions, "define" | "globalName">): Promise<Bundle> {
  const worker = await bundleClassicScript(workerEntry, options);
  const frame = await bundleClassicScript(frameEntry, { ...options, define: { __KIND_SANDBOX_WORKER__: JSON.stringify(worker.code) } });
  const script = frame.code.trim();
  const hash = createHash("sha256").update(script, "utf8").digest("base64");
  return { code: frameDocument(script, hash), files: [...new Set([...worker.files, ...frame.files])] };
}

export function kindSandboxPlugin(): Plugin {
  let root = process.cwd();
  let alias: Alias[] = [];
  let minify = true;
  let frame: Promise<Bundle> | null = null;
  let frameFiles = new Set<string>();

  const frameDocumentOnce = () => {
    frame ??= buildFrameDocument({ root, alias, minify }).then((bundle) => {
      frameFiles = new Set(bundle.files);
      return bundle;
    });
    frame.catch(() => {
      frame = null;
    });
    return frame;
  };

  return {
    name: "otterflo:kind-sandbox",
    configResolved(config) {
      root = config.root;
      // The app's aliases (@otterflo/cad, @otterflo/pcb, …), so a runtime resolves as the app does.
      alias = config.resolve.alias as Alias[];
      minify = config.command === "build";
    },
    configureServer(server) {
      server.watcher.on("change", (file) => {
        if (frameFiles.has(file)) frame = null;
      });
      // Before Vite's own HTML handling, which would add its client script to the page.
      server.middlewares.use(`/${FRAME_FILE}`, (request, response, next) => {
        if (request.method !== "GET" && request.method !== "HEAD") return next();
        frameDocumentOnce().then(
          (bundle) => {
            response.statusCode = 200;
            response.setHeader("Content-Type", "text/html; charset=utf-8");
            for (const [name, value] of Object.entries(FRAME_HEADERS)) response.setHeader(name, value);
            response.end(request.method === "HEAD" ? undefined : bundle.code);
          },
          (error: unknown) => next(error),
        );
      });
    },
    async load(id) {
      if (!id.endsWith(QUERY)) return null;
      const entry = id.slice(0, -QUERY.length);
      const bundle = await bundleClassicScript(entry, { root, alias, minify, globalName: RUNTIME_GLOBAL });
      for (const file of bundle.files) this.addWatchFile(file);
      return `export default ${JSON.stringify(bundle.code)};`;
    },
    async generateBundle() {
      const bundle = await frameDocumentOnce();
      this.emitFile({ type: "asset", fileName: FRAME_FILE, source: bundle.code });
    },
  };
}
