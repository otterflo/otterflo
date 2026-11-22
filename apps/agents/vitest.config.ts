import { defineConfig } from 'vitest/config';

// Unit tests sit next to the code (src/**/*.spec.ts) and need no services.
// The run tests (test/**/*.test.ts, vitest.config.runs.ts) need Postgres and Redis from `make infra`.
export default defineConfig({
  test: {
    root: './',
    include: ['src/**/*.spec.ts'],
    env: { MASTRA_TELEMETRY_DISABLED: '1' },
  },
});
