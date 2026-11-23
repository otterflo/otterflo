import { defineConfig } from 'vitest/config';

// The real image over ACP (test/image.test.ts): needs Docker and `make sandbox-image-otterflo-agent`.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: { MASTRA_TELEMETRY_DISABLED: '1' },
  },
});
