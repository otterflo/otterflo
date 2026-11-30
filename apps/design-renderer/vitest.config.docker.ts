import { defineConfig } from 'vitest/config';

// The real image with real Chromium (test/docker.spec.ts). Opt-in, like the runner's Docker tests:
// OTTERFLO_RENDERER_DOCKER=1 pnpm --filter @otterflo/design-renderer test:docker
// It builds the image first, so the first run takes a few minutes.
export default defineConfig({
  test: {
    root: './',
    include: ['test/**/*.spec.ts'],
    testTimeout: 120_000,
    hookTimeout: 900_000,
  },
});
