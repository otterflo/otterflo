import { defineConfig } from "vitest/config";

// Unit tests sit in a __tests__ folder beside the code they test (src/**/__tests__/*.test.ts).
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts"],
    testTimeout: 60_000,
  },
});
