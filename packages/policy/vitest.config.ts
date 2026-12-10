import { defineConfig } from 'vitest/config';

// The rules against the cases both languages share (cases/*.json): __tests__/*.test.ts.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
  },
});
