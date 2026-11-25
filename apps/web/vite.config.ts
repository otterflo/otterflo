import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { contentSecurityPolicy, productionUrls, withContentSecurityPolicy } from "./src/csp.ts";

const src = fileURLToPath(new URL("./src", import.meta.url));
const uiSrc = fileURLToPath(new URL("../../packages/ui/src", import.meta.url));
// @otterflo/design from its source, so the canvas sees a change to it without a build. The API
// uses its build (packages/design/dist).
const designSrc = fileURLToPath(new URL("../../packages/design/src/index.ts", import.meta.url));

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

export default defineConfig(({ mode, command }) => {
  // Values come from .env files and the environment (Docker sets them in compose).
  const env = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "VITE_");
  // Behind nginx the browser reaches HMR on nginx's port (4300), not Vite's (4301).
  const hmrClientPort = Number(env.VITE_HMR_CLIENT_PORT) || undefined;

  return {
    plugins: [react(), tailwindcss(), ...(command === "build" ? [contentSecurityPolicyPlugin(env)] : [])],
    define: { __OTTERFLO_VERSION__: JSON.stringify(version) },
    resolve: {
      alias: [
        { find: /^@\//, replacement: `${src}/` },
        // packages/ui imports its own files by package name (components.json aliases).
        { find: /^@otterflo\/ui\/(components|lib|hooks)\//, replacement: `${uiSrc}/$1/` },
        { find: /^@otterflo\/design$/, replacement: designSrc },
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
