import { defineConfig } from 'vitest/config';

// Runs the whole worker with mock models (the AI SDK's test models), an in-process MCP server
// and a fake product API, against the Postgres and Redis from `make infra`. test/setup.ts creates
// a separate database (otterflo_agents_test) and uses Redis database 13, so a dev stack's data is
// never touched. Nothing here calls a real model provider.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    env: { MASTRA_TELEMETRY_DISABLED: '1' },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
