import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES } from '../files.js';
import { SANDBOX_TOOLS } from '../titles.js';

// What the product API writes for the runner and the Mac app (packages/agent-registry/tools.json):
// the agent's own tools must name rule keys the runner knows, and its file copies keep to the MCP
// server's limit.
const file = JSON.parse(readFileSync(new URL('../../../../packages/agent-registry/tools.json', import.meta.url), 'utf8')) as {
  tools: Record<string, { source: string }>;
  limits: { fileBytes: number };
};

describe("the agent's own tools, as the runner reads them", () => {
  it('names each by a sandbox rule key of the catalog', () => {
    for (const [tool, { key }] of Object.entries(SANDBOX_TOOLS)) expect(file.tools[key]?.source, tool).toBe('sandbox');
  });

  it('copies files up to the MCP server’s limit for files as base64', () => {
    expect(MAX_FILE_BYTES).toBe(file.limits.fileBytes);
  });
});
