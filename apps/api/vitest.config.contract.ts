import { defineConfig } from 'vitest/config';

// Contract tests (docs/development.md, "Contract tests with Otterflo Cloud"): the whole API, as the
// e2e suites boot it, against a running Otterflo Cloud stack (otterflo-cloud's `make contract-up`)
// instead of the fake cloud. Opt-in: they need that stack and the product's Docker network, so
// `pnpm test:e2e` never runs them. The same global setup: their own database (E2E_DATABASE_NAME)
// and Redis database 15.
export default defineConfig({
  test: {
    root: './',
    include: ['test/contract/**/*.contract-spec.ts'],
    globalSetup: ['./test/setup/global-setup.ts'],
    setupFiles: ['./test/setup/file-state.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
