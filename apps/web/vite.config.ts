import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { contentSecurityPolicy, productionUrls, withContentSecurityPolicy } from "./src/csp.ts";
import { kindSandboxPlugin } from "./vite-plugins/kind-sandbox.ts";

const src = fileURLToPath(new URL("./src", import.meta.url));
const uiSrc = fileURLToPath(new URL("../../packages/ui/src", import.meta.url));
// @otterflo/design from its source, so the canvas sees a change to it without a build. The API
// uses its build (packages/design/dist).
const designSrc = fileURLToPath(new URL("../../packages/design/src/index.ts", import.meta.url));
// @otterflo/pcb from its source too (circuit boards in Design): its types, layout.json's reader and the schematic.
const pcbSrc = fileURLToPath(new URL("../../packages/pcb/src", import.meta.url));
// @otterflo/cad and its subpaths (runtime, starter, samples, wasm-url) from source too, like @otterflo/design.
const cadSrc = fileURLToPath(new URL("../../packages/cad/src", import.meta.url));
// What agents' steps are called (packages/agent-registry/step-names.js), plain JavaScript the API reads too.
const stepNames = fileURLToPath(new URL("../../packages/agent-registry/step-names.js", import.meta.url));
// The built-in lookups' catalog (packages/lookups), plain JavaScript too: the step names read their titles from it.
const lookups = fileURLToPath(new URL("../../packages/lookups/index.js", import.meta.url));
// Addresses and host names off the public internet (packages/net-policy), plain JavaScript the API and the runner read too.
const netPolicy = fileURLToPath(new URL("../../packages/net-policy/index.js", import.meta.url));

// Hosts the dev server answers to: direct (localhost:4301) and through nginx
// (app.otterflo.localhost:4300, see .docker/nginx/default.conf).
const allowedHosts = ["app.otterflo.localhost", "localhost"];

/** package.json's version, shown at the bottom of the help menu (src/shell/help-menu.tsx). */
const version = (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }).version;

/**
 * Production builds carry a Content-Security-Policy (src/csp.ts) for the API and storage they
 * were built for, so they need both URLs; a build without them stops. Not in dev: Vite's dev
 * server needs an inline React Refresh script, and dev keeps src/env.ts's localhost defaults.
 */
function contentSecurityPolicyPlugin(env: Record<string, string>): Plugin {
  const policy = contentSecurityPolicy(productionUrls(env));
  return {
    name: "otterflo:content-security-policy",
    apply: "build",
    transformIndexHtml: (html) => withContentSecurityPolicy(html, policy),
  };
}

/**
 * The root .env's VITE_ settings (docs/development.md, "Environment variables"), as if set in the environment, so they win
 * over apps/web/.env, which is read after them as a fallback until it's gone (2026-11-30: remove apps/web/.env then).
 * Only VITE_ names: the rest of the root file never reaches this process. Docker's dev stack sets OTTERFLO_ROOT_ENV=off
 * and passes the VITE_ settings itself.
 */
function loadRootEnv(mode: string): void {
  if (process.env.OTTERFLO_ROOT_ENV?.trim().toLowerCase() === "off") return;
  const root = loadEnv(mode, fileURLToPath(new URL("../..", import.meta.url)), "VITE_");
  for (const [name, value] of Object.entries(root)) process.env[name] ??= value;
}

export default defineConfig(({ mode, command }) => {
  loadRootEnv(mode);
  // Values come from the environment (Docker sets them in compose; the root .env above), then apps/web's .env files.
  const env = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "VITE_");
  // Behind nginx the browser reaches HMR on nginx's port (4300), not Vite's (4301).
  const hmrClientPort = Number(env.VITE_HMR_CLIENT_PORT) || undefined;

  return {
    // kindSandboxPlugin: the CAD and PCB sandbox's page and runtime bundles (vite-plugins/kind-sandbox.ts).
    plugins: [react(), tailwindcss(), kindSandboxPlugin(), ...(command === "build" ? [contentSecurityPolicyPlugin(env)] : [])],
    define: { __OTTERFLO_VERSION__: JSON.stringify(version) },
    resolve: {
      alias: [
        { find: /^@\//, replacement: `${src}/` },
        // packages/ui imports its own files by package name (components.json aliases).
        { find: /^@otterflo\/ui\/(components|lib|hooks)\//, replacement: `${uiSrc}/$1/` },
        { find: /^@otterflo\/design$/, replacement: designSrc },
        { find: /^@otterflo\/pcb$/, replacement: `${pcbSrc}/index.ts` },
        // A query rides along (`@otterflo/pcb/runtime?kind-runtime`, the design sandbox's bundle).
        { find: /^@otterflo\/pcb\/(runtime|starter)(\?.*)?$/, replacement: `${pcbSrc}/$1.ts$2` },
        { find: /^@otterflo\/pcb\/schematic$/, replacement: `${pcbSrc}/schematic/index.ts` },
        { find: /^@otterflo\/cad$/, replacement: `${cadSrc}/index.ts` },
        { find: /^@otterflo\/cad\/([\w-]+)(\?.*)?$/, replacement: `${cadSrc}/$1.ts$2` },
        { find: /^@otterflo\/agent-registry\/step-names$/, replacement: stepNames },
        { find: /^@otterflo\/lookups$/, replacement: lookups },
        { find: /^@otterflo\/net-policy$/, replacement: netPolicy },
      ],
      // One copy of the libraries that hold module state, whichever package imports them.
      // Not @base-ui/react: only packages/ui depends on it, and deduping a package the app can't
      // resolve keeps Vite from pre-bundling it, so its CommonJS helper fails in the browser.
      dedupe: ["react", "react-dom", "sonner", "next-themes"],
    },
    server: {
      host: "0.0.0.0",
      port: 4301,
      strictPort: true,
      allowedHosts,
      hmr: hmrClientPort ? { clientPort: hmrClientPort } : undefined,
    },
    preview: {
      host: "0.0.0.0",
      port: 4301,
      strictPort: true,
      allowedHosts,
    },
    build: {
      // The same bundle runs in browsers and, later, in the Tauri desktop shell.
      target: "es2022",
      sourcemap: true,
    },
  };
});
