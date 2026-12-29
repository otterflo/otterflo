import { defineConfig } from 'vitest/config';
import { EvenParts } from './test/setup/parts.js';

// End-to-end tests boot the whole API against the Postgres and Redis from `make infra`.
// test/setup/global-setup.ts creates and migrates a separate database (otterflo_api_test), which
// each suite file copies for itself (test/setup/file-state.ts), and the suites use Redis database
// 15, emptied before each file, so a dev stack's data is never touched and no suite sees another's.
// The storage service is replaced by the in-memory one in test/mock-storage.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/setup/global-setup.ts'],
    setupFiles: ['./test/setup/file-state.ts'],
    // Suites share one database and one Redis stream, so they run one at a time.
    fileParallelism: false,
    // CI runs them in parts, each on a machine with its own Postgres and Redis (`--shard=2/8`).
    sequence: { sequencer: EvenParts },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
