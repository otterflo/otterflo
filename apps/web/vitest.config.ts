import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));
const uiSrc = fileURLToPath(new URL("../../packages/ui/src", import.meta.url));
const designSrc = fileURLToPath(new URL("../../packages/design/src/index.ts", import.meta.url));
const pcbSrc = fileURLToPath(new URL("../../packages/pcb/src", import.meta.url));
// @otterflo/cad and its subpaths (runtime, starter, samples, wasm-url) from source too, like @otterflo/design.
const cadSrc = fileURLToPath(new URL("../../packages/cad/src", import.meta.url));
const stepNames = fileURLToPath(new URL("../../packages/agent-registry/step-names.js", import.meta.url));
// The built-in lookups' catalog (packages/lookups), plain JavaScript too: the step names read their titles from it.
const lookups = fileURLToPath(new URL("../../packages/lookups/index.js", import.meta.url));
const netPolicy = fileURLToPath(new URL("../../packages/net-policy/index.js", import.meta.url));
const require = createRequire(import.meta.url);
// Hugeicons' ESM entry re-exports each of its ~6,000 icons from a file of its own, so every test
// file that touches an icon loaded thousands of modules (over half a second each, more under
// load). Its CommonJS build is one file with the same named exports; tests load that instead.
const hugeicons = path.join(path.dirname(require.resolve("@hugeicons/core-free-icons/package.json", { paths: [uiSrc] })), "dist/cjs/index.js");

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${src}/` },
      // packages/ui imports its own files by package name, as in vite.config.ts.
      { find: /^@otterflo\/ui\/(components|lib|hooks)\//, replacement: `${uiSrc}/$1/` },
      // @otterflo/design from its source, as in vite.config.ts.
      { find: /^@otterflo\/design$/, replacement: designSrc },
      // @otterflo/pcb from its source, as in vite.config.ts.
      { find: /^@otterflo\/pcb$/, replacement: `${pcbSrc}/index.ts` },
      { find: /^@otterflo\/pcb\/(runtime|starter)$/, replacement: `${pcbSrc}/$1.ts` },
      { find: /^@otterflo\/pcb\/schematic$/, replacement: `${pcbSrc}/schematic/index.ts` },
      { find: /^@otterflo\/cad$/, replacement: `${cadSrc}/index.ts` },
      { find: /^@otterflo\/cad\/([\w-]+)$/, replacement: `${cadSrc}/$1.ts` },
      { find: /^@otterflo\/agent-registry\/step-names$/, replacement: stepNames },
      { find: /^@otterflo\/lookups$/, replacement: lookups },
      { find: /^@otterflo\/net-policy$/, replacement: netPolicy },
      { find: /^@hugeicons\/core-free-icons$/, replacement: hugeicons },
    ],
  },
  test: {
    // The data layer is plain TypeScript; tests inject fakes for fetch, timers and WebSocket.
    environment: "node",
    // packages/ui and packages/agent-registry have no test runner of their own: their tests run here, with the app's.
    include: [
      "src/**/*.test.ts",
      // The design sandbox's Vite plugin (vite-plugins/kind-sandbox.ts).
      "vite-plugins/**/__tests__/*.test.ts",
      "../../packages/ui/src/**/__tests__/*.test.ts",
      "../../packages/agent-registry/__tests__/*.test.ts",
    ],
    setupFiles: ["./vitest.setup.ts"],
  },
});
