import { defineConfig } from 'vitest/config';

// Unit tests sit in a __tests__ folder beside the code they test and need no browser: the
// renderer is faked where a test needs one. The real image is vitest.config.docker.ts.
export default defineConfig({
  test: {
    root: './',
    include: ['src/**/__tests__/**/*.spec.ts'],
  },
});
