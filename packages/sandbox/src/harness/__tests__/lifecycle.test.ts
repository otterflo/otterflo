import { beforeEach, describe, expect, it } from 'vitest';
import { FakeSandboxProvider } from '../../testing/fake-sandbox.js';
import { FakeStorage } from '../../testing/fake-storage.js';
import type { HarnessCallbacks, HarnessRun } from '../../types.js';
import { type LifecycleOptions, runInSandbox } from '../lifecycle.js';

let storage: FakeStorage;
let provider: FakeSandboxProvider;
const usage = { inputTokens: 0, outputTokens: 0, costCents: 0 };
const callbacks: HarnessCallbacks = { onEvent: () => {}, requestApproval: async () => ({ decision: 'allow_once' }), signal: new AbortController().signal };

function run(): HarnessRun {
  return {
    runId: 'run-1',
    instruction: 'Tidy the launch folder.',
    workdir: '/workspace',
    model: { provider: 'anthropic', id: 'claude-opus-5-5' },
    mcpServers: [],
    rules: {},
    budget: { maxCostCents: 0, maxMinutes: 0 },
    files: { storageUrl: 'http://storage.test', folder: '/Marketing/Spring launch', token: async () => 'storage-token' },
  };
}

function options(extra: Partial<LifecycleOptions> = {}): LifecycleOptions {
  return { sandboxes: provider, image: 'otterflo-sandbox:test', harness: 'opencode', fetch: storage.fetch, log: () => {}, ...extra };
}

beforeEach(() => {
  storage = new FakeStorage();
  provider = new FakeSandboxProvider();
  storage.addFile('/Marketing/Spring launch/brief.md', '# Brief');
  storage.addFile('/Marketing/Spring launch/old.md', 'Old notes');
});

describe('runInSandbox', () => {
  it('reports the files it did not save and the ones the agent deleted, apart from the summary', async () => {
    const result = await runInSandbox(options({ workspace: { limits: { maxFileBytes: 1024 } } }), run(), callbacks, async ({ sandbox }) => {
      const box = provider.created[0]!.sandbox;
      expect(box).toBe(sandbox);
      box.put('brief.md', '# Brief, edited');
      box.put('big.bin', 'x'.repeat(2048));
      box.files.delete('/workspace/old.md');
      return { status: 'finished', summary: 'Tidied the folder.', usage };
    });
    expect(result).toEqual({
      status: 'finished',
      summary: 'Tidied the folder.',
      usage,
      changedFiles: ['/Marketing/Spring launch/brief.md'],
      skipped: [{ path: '/Marketing/Spring launch/big.bin', reason: 'Larger than 1 KiB.' }],
      deleted: ['/Marketing/Spring launch/old.md'],
    });
    expect(provider.created[0]!.sandbox.stopped).toBe(true);
  });

  it('keeps the sandbox for a while when the files could not be saved, and says why', async () => {
    const before = Date.now();
    const result = await runInSandbox(
      options({ workspace: { retry: { attempts: 2, delayMs: 1 } }, keepFailedMs: 200 }),
      run(),
      callbacks,
      async () => {
        provider.created[0]!.sandbox.put('brief.md', '# Brief, edited');
        storage.unavailable = 1_000;
        return { status: 'finished', summary: 'Edited the brief.', usage };
      },
    );
    expect(result).toMatchObject({
      status: 'failed',
      summary: 'Edited the brief.',
      changedFiles: [],
      saveError: "The storage service is restarting. The run's sandbox is kept for 1 second, so they can be recovered.",
    });
    const box = provider.created[0]!.sandbox;
    expect(box.stopped).toBe(false);
    // Marked as kept, until when: a worker that starts again meanwhile leaves it alone.
    expect(box.keptUntil!.getTime()).toBeGreaterThanOrEqual(before + 200);
    expect(box.keptUntil!.getTime()).toBeLessThanOrEqual(Date.now() + 200);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(box.stopped).toBe(true);
  });

  it('leaves an agent’s own settings out of the copy', async () => {
    storage.addFile('/Marketing/Spring launch/.mcp.json', '{}', 'application/json');
    await runInSandbox(options({ workspace: { leaveOut: ['.mcp.json'] } }), run(), callbacks, async () => {
      expect(provider.created[0]!.sandbox.files.has('/workspace/.mcp.json')).toBe(false);
      expect(provider.created[0]!.sandbox.text('brief.md')).toBe('# Brief');
      return { status: 'finished', summary: 'Done.', usage };
    });
  });
});
