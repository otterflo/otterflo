import { defineConfig } from 'vitest/config';

// The catalog's shape, counts and price helpers: __tests__/*.test.ts.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
  },
});
