import { defineConfig } from 'vitest/config';

// Unit tests sit next to the code (src/**/*.spec.ts) and need no services.
// Decorator settings (experimentalDecorators, emitDecoratorMetadata) come from tsconfig.json.
export default defineConfig({
  test: {
    root: './',
    include: ['src/**/*.spec.ts'],
  },
});
