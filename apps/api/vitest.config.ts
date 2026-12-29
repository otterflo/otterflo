import { defineConfig } from 'vitest/config';

// Unit tests sit in a __tests__ folder beside the code they test (src/**/__tests__/*.spec.ts, and
// test/setup's own) and need no services. Decorator settings (experimentalDecorators, emitDecoratorMetadata) come
// from tsconfig.json.
export default defineConfig({
  test: {
    root: './',
    include: ['src/**/__tests__/**/*.spec.ts', 'test/setup/__tests__/*.spec.ts'],
  },
});
