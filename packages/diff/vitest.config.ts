import { defineConfig } from 'vitest/config';

// The functions against the cases the runner's tests read too (cases/*.json), and git's own patch
// text (__tests__/fixtures): __tests__/*.test.ts.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    passWithNoTests: true,
  },
});
