// End to end: real OpenCode 2.3.2 in the real sandbox image, driven by both harnesses (HTTP
// API and ACP), with a scripted model and MCP server inside the sandbox (fixtures/
// scripted-model.mjs) and a fake storage service on the worker's side. No real model is called.
//
// Opt in: OTTERFLO_SANDBOX_E2E=1 pnpm --filter @otterflo/sandbox test
// Needs Docker and the image: pnpm --filter @otterflo/sandbox build:image
import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { CLAUDE_CODE } from '../src/agents/acp-agents.js';
import { createHarness } from '../src/harnesses.js';
import { DockerEngine, findDockerSocket } from '../src/docker/engine.js';
import { DockerSandboxProvider } from '../src/docker/provider.js';
import { DEFAULT_SANDBOX_IMAGE } from '../src/opencode/version.js';
import { FakeStorage } from '../src/testing/fake-storage.js';
import type { ApprovalRequest, HarnessEvent, HarnessRun, Sandbox, SandboxCreateOptions, SandboxProvider } from '../src/types.js';

const enabled = process.env.OTTERFLO_SANDBOX_E2E === '1';
const socketPath = enabled ? await findDockerSocket() : undefined;
const hasImage = socketPath
  ? (await new DockerEngine({ socketPath }).request('GET', `/images/${encodeURIComponent(DEFAULT_SANDBOX_IMAGE)}/json`)).status === 200
  : false;
const engine = socketPath ? new DockerEngine({ socketPath }) : undefined;
const hasClaudeImage = engine ? (await engine.request('GET', `/images/${encodeURIComponent(CLAUDE_CODE.image)}/json`)).status === 200 : false;
const scripts = {
  '/tmp/scripted-model.mjs': readFileSync(new URL('./fixtures/scripted-model.mjs', import.meta.url), 'utf8'),
  '/tmp/scripted-anthropic.mjs': readFileSync(new URL('./fixtures/scripted-anthropic.mjs', import.meta.url), 'utf8'),
};

const NETWORK = 'otterflo-sandbox-e2e-egress';
afterAll(async () => {
  await engine?.request('DELETE', `/networks/${NETWORK}`);
});

/** A Docker provider that starts the scripted model and MCP server in each new sandbox. */
class ScriptedSandboxes implements SandboxProvider {
  readonly kind = 'docker' as const;
  readonly #docker = new DockerSandboxProvider({ ...(socketPath ? { socketPath } : {}), namePrefix: 'otterflo-sandbox-e2e-', egressNetwork: NETWORK });

  async create(options: SandboxCreateOptions): Promise<Sandbox> {
    const sandbox = await this.#docker.create(options);
    await sandbox.writeFiles(Object.entries(scripts).map(([path, content]) => ({ path, content })));
    for (const path of Object.keys(scripts)) await sandbox.exec(['sh', '-c', `(node ${path} >${path}.log 2>&1 </dev/null &)`], { env: process.env.SCRIPTED_DEBUG ? { SCRIPTED_DEBUG: '1' } : {} });
    return sandbox;
  }
}

function run(): HarnessRun {
  return {
    runId: 'e2e-run',
    instruction: 'Write hello.txt and read the notes.',
    workdir: '/workspace',
    model: { provider: 'openai-compatible', id: 'test-model', baseUrl: 'http://127.0.0.1:9999/v1', apiKey: 'not-a-real-key' },
    mcpServers: [{ name: 'otterflo', url: 'http://127.0.0.1:9998/mcp', headers: { Authorization: 'Bearer e2e-token' } }],
    rules: { '*': 'ask', read: 'allowed' },
    budget: { maxCostCents: 500, maxMinutes: 5 },
    files: { storageUrl: 'http://storage.test', folder: '/Engineering/demo', token: async () => 'storage-token' },
  };
}

describe.skipIf(!enabled || !hasImage)('OpenCode end to end in a real sandbox', () => {
  for (const protocol of ['http', 'acp'] as const) {
    it(`runs over ${protocol}: approvals, steps, MCP and files saved back`, async () => {
      const storage = new FakeStorage();
      storage.addFile('/Engineering/demo/README.md', '# Demo\n');
      const routed: typeof fetch = (input, init) =>
        String(input instanceof Request ? input.url : input).startsWith('http://storage.test') ? storage.fetch(input, init) : globalThis.fetch(input, init);
      const harness = createHarness('opencode', { sandboxes: new ScriptedSandboxes(), opencode: protocol, fetch: routed });
      const events: HarnessEvent[] = [];
      const approvals: ApprovalRequest[] = [];

      const result = await harness!.run(run(), {
        onEvent: (event) => events.push(event),
        requestApproval: async (request) => {
          approvals.push(request);
          return { decision: 'allow_once' };
        },
        signal: new AbortController().signal,
      });

      expect(result.status).toBe('finished');
      expect(result.summary).toBe('All done. I wrote hello.txt and read the notes.');
      expect(result.changedFiles).toEqual(['/Engineering/demo/hello.txt']);
      expect(storage.text('/Engineering/demo/hello.txt')).toBe('hello from the sandbox\n');
      expect(result.usage.inputTokens).toBeGreaterThan(0);
      expect(approvals.map((request) => [request.tool, request.title])).toEqual([
        ['shell', 'Run echo hello from the sandbox > hello.txt'],
        ['read_file', 'Read /Engineering/demo/notes.md'],
      ]);
      const steps = events.filter((event) => event.type === 'step.finished').map((event) => (event.type === 'step.finished' ? event.status : ''));
      expect(steps).toEqual(['ok', 'ok']);
      const text = events.map((event) => (event.type === 'message.delta' ? event.text : '')).join('');
      expect(text).toContain('All done.');
    }, 120_000);
  }
});

describe.skipIf(!enabled || !hasClaudeImage)('Claude Code end to end in a real sandbox', () => {
  it('runs over ACP with its rules as managed settings', async () => {
    const storage = new FakeStorage();
    storage.addFile('/Engineering/demo/README.md', '# Demo\n');
    const routed: typeof fetch = (input, init) =>
      String(input instanceof Request ? input.url : input).startsWith('http://storage.test') ? storage.fetch(input, init) : globalThis.fetch(input, init);
    const logs: string[] = [];
    const harness = createHarness('claude-code', { sandboxes: new ScriptedSandboxes(), fetch: routed, log: (message, details) => logs.push(`${message} ${JSON.stringify(details ?? {})}`) });
    const events: HarnessEvent[] = [];
    const approvals: ApprovalRequest[] = [];
    const result = await harness!.run(
      { ...run(), model: { provider: 'anthropic', id: 'claude-opus-5-5', apiKey: 'not-a-real-key', baseUrl: 'http://127.0.0.1:9997' } },
      {
        onEvent: (event) => events.push(event),
        requestApproval: async (request) => {
          approvals.push(request);
          return { decision: 'allow_once' };
        },
        signal: new AbortController().signal,
      },
    );
    const debug = process.env.OTTERFLO_SANDBOX_E2E_DEBUG;
    if (debug) writeFileSync(debug, JSON.stringify({ result, approvals, events, logs }, null, 1));
    expect(result.status).toBe('finished');
    expect(result.summary).toBe('All done. I wrote hello.txt and read the notes.');
    expect(result.changedFiles).toEqual(['/Engineering/demo/hello.txt']);
    expect(storage.text('/Engineering/demo/hello.txt')).toBe('hello from the sandbox\n');
    expect(result.usage.inputTokens).toBeGreaterThan(0);
    // Bash and the MCP tool ask (rules: '*' ask). ToolSearch, Claude Code's tool lookup, is no step.
    expect(approvals.map((request) => [request.tool, request.title])).toEqual([
      ['shell', 'Run echo hello from the sandbox > hello.txt'],
      ['read_file', 'Read /Engineering/demo/notes.md'],
    ]);
    const started = events.flatMap((event) => (event.type === 'step.started' ? [[event.tool.server, event.tool.name]] : []));
    expect(started).toEqual([
      ['sandbox', 'shell'],
      ['otterflo', 'read_file'],
    ]);
  }, 180_000);
});
