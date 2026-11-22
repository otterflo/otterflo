import { defineConfig } from 'vitest/config';

// Unit tests sit next to the code (src/**/*.test.ts) and use fakes for Docker, OpenCode and
// storage. test/ holds the tests that start real containers; they skip without Docker.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 15_000,
  },
});
