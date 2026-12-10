import { defineConfig } from 'vitest/config';

// The real image over ACP (test/image.test.ts): needs Docker and `make sandbox-image-agent`.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: { PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' },
  },
});
