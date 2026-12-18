import { defineConfig } from 'vitest/config';

// The functions against the cases the runner's tests read too (cases/*.json): __tests__/*.test.ts.
// None yet: stream D writes them (contracts/git-changes.md, "Tests stream D writes").
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    passWithNoTests: true,
  },
});
