import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));
const uiSrc = fileURLToPath(new URL("../../packages/ui/src", import.meta.url));
const designSrc = fileURLToPath(new URL("../../packages/design/src/index.ts", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${src}/` },
      // packages/ui imports its own files by package name, as in vite.config.ts.
      { find: /^@otterflo\/ui\/(components|lib|hooks)\//, replacement: `${uiSrc}/$1/` },
      // @otterflo/design from its source, as in vite.config.ts.
      { find: /^@otterflo\/design$/, replacement: designSrc },
    ],
  },
  test: {
    // The data layer is plain TypeScript; tests inject fakes for fetch, timers and WebSocket.
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
  },
});
