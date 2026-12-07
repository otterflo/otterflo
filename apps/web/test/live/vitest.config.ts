import { defineConfig } from "vitest/config";
import base from "../../vitest.config.ts";

// The live interop suite only (./run.sh starts what it needs): the app's aliases, its own files.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ["test/live/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
