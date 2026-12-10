import { defineConfig } from 'vitest/config';

// Unit tests (src/**/__tests__) run the agent in the test process, over ACP on in-memory streams,
// against a fake MCP server and a scripted model (Pi's own HTTP clients, against the scripted model proxy). The image test is vitest.config.image.ts.
export default defineConfig({
  test: {
    root: './',
    include: ['src/**/*.spec.ts'],
    env: { PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' },
  },
});
