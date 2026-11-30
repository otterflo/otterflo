import { defineConfig } from 'vitest/config';

// End-to-end tests boot the whole API against the Postgres and Redis from `make infra`.
// test/setup/global-setup.ts creates and migrates a separate database (otterflo_api_test),
// and the suites use Redis database 15, so a dev stack's data is never touched.
// The storage service is replaced by the in-memory one in test/mock-storage.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/setup/global-setup.ts'],
    // Suites share one database and one Redis stream, so they run one at a time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
