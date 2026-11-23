import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeOpencode } from '../../testing/fake-opencode.js';
import { FakeSandboxProvider, type FakeSandbox } from '../../testing/fake-sandbox.js';
import { FakeStorage } from '../../testing/fake-storage.js';
import type { ApprovalDecision, ApprovalRequest, HarnessEvent, HarnessRun } from '../../types.js';
import { OpencodeHarness } from '../harness.js';

const tokens = (input: number, output: number) => ({ input, output, reasoning: 0, cache: { read: 0, write: 0 } });

let opencode: FakeOpencode;
let provider: FakeSandboxProvider;
let url: string;
let events: HarnessEvent[];
let approvals: ApprovalRequest[];
let decide: (request: ApprovalRequest) => Promise<ApprovalDecision>;
let logs: string[];

beforeEach(async () => {
  opencode = new FakeOpencode();
  url = await opencode.listen();
  provider = new FakeSandboxProvider();
  provider.configure = (sandbox) => {
    sandbox.endpoints.set(4096, url);
    sandbox.onExec = (command, options) => {
      if (command[0] === 'sh' && command[2]?.includes('opencode serve')) {
        opencode.password = options.env?.OPENCODE_PASSWORD ?? '';
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return undefined;
    };
  };
  events = [];
  approvals = [];
  logs = [];
  decide = async () => ({ decision: 'allow_once' });
});

afterEach(async () => {
  await opencode.close();
});

function baseRun(overrides: Partial<HarnessRun> = {}): HarnessRun {
  return {
    runId: 'run-1',
    instruction: 'Run the tests and fix what fails.',
    workdir: '/workspace',
    model: { provider: 'anthropic', id: 'claude-opus-5-5', apiKey: 'sk-test-key' },
    mcpServers: [{ name: 'otterflo', url: 'http://api.otterflo.localhost:4300/mcp', headers: { Authorization: 'Bearer mcp-run-token' } }],
    rules: { '*': 'ask', read: 'allowed' },
    budget: { maxCostCents: 500, maxMinutes: 30 },
    ...overrides,
  };
}

function start(run: HarnessRun, signal = new AbortController().signal, options: Partial<ConstructorParameters<typeof OpencodeHarness>[0]> = {}) {
  const harness = new OpencodeHarness({ sandboxes: provider, log: (message) => logs.push(message), stopTimeoutMs: 1_000, ...options });
  return harness.run(run, {
    onEvent: (event) => events.push(event),
    requestApproval: async (request) => {
      approvals.push(request);
      return decide(request);
    },
    signal,
  });
}

function sandbox(): FakeSandbox {
  const created = provider.created[0];
  if (!created) throw new Error('No sandbox was created.');
  return created.sandbox;
}

describe('OpencodeHarness', () => {
  it('runs the instruction, streams text and steps, asks for approval and reports usage', async () => {
    opencode.script = async (context) => {
      context.text('msg_1', 'Let me run the tests.');
      context.tool('call_1', 'shell', { command: 'npm test', description: 'Run the tests' });
      const reply = await context.ask({ action: 'shell', resources: ['npm test'], save: ['npm *'], source: { type: 'tool', messageID: 'msg_1', id: 'call_1' } });
      expect(reply).toEqual({ decision: 'once' });
      context.emit('session.tool.success', { assistantMessageID: 'msg_1', id: 'call_1', content: [{ type: 'text', text: 'ok' }], metadata: { exit: 0 }, executed: true });
      context.tool('call_2', 'read', { path: '/workspace/package.json' });
      context.emit('session.tool.success', { assistantMessageID: 'msg_1', id: 'call_2', content: [], executed: true });
      context.usage(0.0123, { input: 1000, output: 200, reasoning: 50, cache: { read: 300, write: 100 } });
      context.text('msg_2', 'All tests pass.');
      context.emit('session.execution.succeeded', {});
    };

    const result = await start(baseRun());

    expect(result).toEqual({
      status: 'finished',
      summary: 'All tests pass.',
      usage: { inputTokens: 1400, outputTokens: 250, costCents: 2 },
      changedFiles: [],
    });
    expect(events).toEqual([
      { type: 'message.delta', text: 'Let me run the tests.' },
      { type: 'step.started', stepId: 'call_1', tool: { name: 'shell', server: 'sandbox' }, title: 'Run npm test' },
      { type: 'step.finished', stepId: 'call_1', status: 'ok', summary: 'Done' },
      { type: 'step.started', stepId: 'call_2', tool: { name: 'read', server: 'sandbox' }, title: 'Read package.json' },
      { type: 'step.finished', stepId: 'call_2', status: 'ok', summary: 'Done' },
      { type: 'message.delta', text: '\n\n' },
      { type: 'message.delta', text: 'All tests pass.' },
    ]);
    expect(approvals).toEqual([
      {
        tool: 'shell',
        title: 'Run npm test',
        details: "It runs in the run's sandbox, which has a copy of the project's files.",
        input: { command: 'npm test', description: 'Run the tests' },
      },
    ]);

    // The session gets the run's model, folder and rules; the prompt is the instruction.
    expect(opencode.sessions[0]).toMatchObject({
      agent: 'build',
      model: { providerID: 'anthropic', id: 'claude-opus-5-5' },
      location: { directory: '/workspace' },
    });
    const rules = opencode.sessions[0]?.permissions as { action: string; effect: string }[];
    expect(rules[0]).toEqual({ action: '*', resource: '*', effect: 'ask' });
    expect(rules).toContainEqual({ action: 'read', resource: '*', effect: 'allow' });
    expect(opencode.prompts).toEqual(['Run the tests and fix what fails.']);

    // The config, with the key, is a read-only file; the password is not in the container's env.
    const box = sandbox();
    expect(box.readOnly.has('/etc/otterflo/opencode.json')).toBe(true);
    const config = JSON.parse(box.text('/etc/otterflo/opencode.json') ?? '{}');
    expect(config.providers.anthropic.settings.apiKey).toBe('sk-test-key');
    expect(config.mcp.servers.otterflo.headers).toEqual({ Authorization: 'Bearer mcp-run-token' });
    expect(provider.created[0]?.options).toMatchObject({ network: 'egress', ports: [4096], workdir: '/workspace', labels: { 'dev.otterflo.run': 'run-1' } });
    expect(JSON.stringify(provider.created[0]?.options)).not.toContain(opencode.password);
    expect(box.stopped).toBe(true);
  });

  it('sends a denial back to the agent as its reason, and marks the step denied', async () => {
    decide = async () => ({ decision: 'deny', message: 'Use the staging database instead.' });
    opencode.script = async (context) => {
      context.tool('call_1', 'otterflo_write_file', { path: '/Marketing/plan.md', content: '# New plan' });
      await context.ask({ action: 'otterflo_write_file', resources: ['*'], source: { type: 'tool', messageID: 'm', id: 'call_1' } });
      context.emit('session.tool.failed', { id: 'call_1', error: { type: 'permission.rejected', message: 'Use the staging database instead.' }, executed: false });
      context.text('msg_2', 'I left the plan alone.');
      context.emit('session.execution.succeeded', {});
    };

    const result = await start(baseRun());

    expect(opencode.replies).toEqual([{ requestID: expect.any(String), decision: 'reject', message: 'Use the staging database instead.' }]);
    expect(approvals[0]).toMatchObject({ tool: 'write_file', title: 'Save /Marketing/plan.md' });
    expect(events).toContainEqual({ type: 'step.finished', stepId: 'call_1', status: 'denied', summary: 'Denied: Use the staging database instead.' });
    expect(result.status).toBe('finished');
  });

  it('always sends a reason with a denial, so the run carries on', async () => {
    decide = async () => ({ decision: 'deny' });
    opencode.script = async (context) => {
      context.tool('call_1', 'shell', { command: 'rm -rf build' });
      await context.ask({ action: 'shell', resources: ['rm -rf build'], source: { type: 'tool', messageID: 'm', id: 'call_1' } });
      context.emit('session.tool.failed', { id: 'call_1', error: { type: 'permission.rejected', message: 'x' }, executed: false });
      context.emit('session.execution.succeeded', {});
    };
    await start(baseRun());
    expect(opencode.replies[0]?.decision).toBe('reject');
    expect(opencode.replies[0]?.message).toMatch(/said no/);
    expect(events).toContainEqual({ type: 'step.finished', stepId: 'call_1', status: 'denied', summary: 'Denied' });
  });

  it('tells the agent to carry on when nobody answered in time', async () => {
    const carryOn = "Nobody answered the approval for shell within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.";
    decide = async () => ({ decision: 'deny', message: carryOn, expired: true });
    opencode.script = async (context) => {
      context.tool('call_1', 'shell', { command: 'npm test' });
      await context.ask({ action: 'shell', resources: ['npm test'], source: { type: 'tool', messageID: 'm', id: 'call_1' } });
      context.emit('session.tool.failed', { id: 'call_1', error: { type: 'permission.rejected', message: carryOn }, executed: false });
      context.emit('session.execution.succeeded', {});
    };
    await start(baseRun());
    expect(opencode.replies[0]).toMatchObject({ decision: 'reject', message: carryOn });
    expect(events).toContainEqual({ type: 'step.finished', stepId: 'call_1', status: 'denied', summary: 'Nobody answered in time' });
  });

  it('answers later requests for a tool after "Always allow", without asking again', async () => {
    decide = async () => ({ decision: 'always_allow' });
    opencode.script = async (context) => {
      for (const id of ['call_1', 'call_2', 'call_3']) {
        context.tool(id, 'shell', { command: `echo ${id}` });
        await context.ask({ action: 'shell', resources: [`echo ${id}`], source: { type: 'tool', messageID: 'm', id } });
        context.emit('session.tool.success', { id, metadata: { exit: 0 }, executed: true });
      }
      context.emit('session.execution.succeeded', {});
    };
    await start(baseRun());
    expect(approvals).toHaveLength(1);
    expect(opencode.replies.map((reply) => reply.decision)).toEqual(['once', 'once', 'once']);
  });

  it('stops when the signal aborts, even while waiting for an approval', async () => {
    const controller = new AbortController();
    decide = () => new Promise(() => {});
    opencode.script = async (context) => {
      context.tool('call_1', 'shell', { command: 'npm publish' });
      void context.ask({ action: 'shell', resources: ['npm publish'], source: { type: 'tool', messageID: 'm', id: 'call_1' } });
      setTimeout(() => controller.abort(), 50);
    };
    const result = await start(baseRun(), controller.signal);
    expect(result.status).toBe('stopped');
    expect(result.summary).toBe('Stopped.');
    expect(opencode.interrupts).toHaveLength(1);
    expect(events).toContainEqual({ type: 'step.finished', stepId: 'call_1', status: 'error', summary: 'Stopped' });
    expect(sandbox().stopped).toBe(true);
  });

  it('stops at the spending limit', async () => {
    opencode.script = async (context) => {
      context.usage(0.02, tokens(100, 10));
      context.usage(0.06, tokens(300, 30));
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    };
    const result = await start(baseRun({ budget: { maxCostCents: 5, maxMinutes: 30 } }));
    expect(result).toMatchObject({ status: 'stopped', summary: "Stopped at the run's spending limit of $0.05.", usage: { costCents: 6 } });
    expect(opencode.interrupts).toHaveLength(1);
  });

  it('stops at the time limit', async () => {
    opencode.script = () => new Promise(() => {});
    const result = await start(baseRun({ budget: { maxCostCents: 500, maxMinutes: 0.002 } }));
    expect(result).toMatchObject({ status: 'stopped', summary: "Stopped after 0.002 minutes, the run's time limit." });
  });

  it('does not count time spent waiting for an approval', async () => {
    // A 0.005 minute (300 ms) budget, and an approval that takes 500 ms to answer.
    decide = () => new Promise((resolve) => setTimeout(() => resolve({ decision: 'allow_once' }), 500));
    opencode.script = async (context) => {
      context.tool('call_1', 'shell', { command: 'ls' });
      await context.ask({ action: 'shell', resources: ['ls'], source: { type: 'tool', messageID: 'm', id: 'call_1' } });
      context.emit('session.tool.success', { id: 'call_1', metadata: { exit: 0 }, executed: true });
      context.emit('session.execution.succeeded', {});
    };
    const result = await start(baseRun({ budget: { maxCostCents: 500, maxMinutes: 0.005 } }));
    expect(result.status).toBe('finished');
  });

  it('keeps the last message for the summary, at most 200,000 characters of a block', async () => {
    opencode.script = async (context) => {
      context.text('msg_1', 'An early message.');
      context.text('msg_2', 'y'.repeat(300_000));
      context.emit('session.execution.succeeded', {});
    };
    const result = await start(baseRun());
    expect(result).toMatchObject({ status: 'finished', summary: 'y'.repeat(200_000) });
  });

  it('reports a failed execution', async () => {
    opencode.script = async (context) => {
      context.emit('session.execution.failed', { error: { type: 'provider.auth', message: 'The API key was rejected.' } });
    };
    const result = await start(baseRun());
    expect(result).toMatchObject({ status: 'failed', summary: 'The run failed: The API key was rejected.' });
  });

  it('copies the folder in and saves what changed, with conflicts reported', async () => {
    const storage = new FakeStorage();
    storage.addFile('/Engineering/api/README.md', '# API');
    storage.addFile('/Engineering/api/src/index.ts', 'export {};');
    opencode.script = async (context) => {
      const box = sandbox();
      expect(box.text('README.md')).toBe('# API');
      box.put('README.md', '# API\n\nNow with docs.');
      box.put('src/index.ts', 'export const x = 1;');
      box.put('docs/usage.md', 'Usage');
      storage.saveAsSomeoneElse('/Engineering/api/src/index.ts', 'export const y = 2;');
      context.text('msg_1', 'Added docs.');
      context.emit('session.execution.succeeded', {});
    };
    // One fetch for both services: storage calls go to the fake, OpenCode calls go out.
    const routed: typeof fetch = (input, init) =>
      String(input instanceof Request ? input.url : input).startsWith('http://storage.test') ? storage.fetch(input, init) : globalThis.fetch(input, init);
    const result = await start(
      baseRun({ files: { storageUrl: 'http://storage.test', folder: '/Engineering/api', token: async () => 'storage-token' } }),
      undefined,
      { fetch: routed },
    );
    expect(result.status).toBe('finished');
    expect(result.changedFiles).toEqual(['/Engineering/api/README.md', '/Engineering/api/docs/usage.md']);
    expect(result.conflicts).toEqual(['/Engineering/api/src/index.ts']);
    // What wasn't saved comes in its own fields; the worker adds it to the run's summary.
    expect(result.summary).toBe('Added docs.');
    expect(storage.text('/Engineering/api/README.md')).toBe('# API\n\nNow with docs.');
    expect(storage.text('/Engineering/api/src/index.ts')).toBe('export const y = 2;');
    expect(storage.requests.every((request) => request.token === 'storage-token')).toBe(true);
  });

  it('catches up on a permission request it missed while the event stream was down', async () => {
    opencode.script = async (context) => {
      opencode.dropStreams();
      const reply = await context.ask({ action: 'shell', resources: ['ls'], source: { type: 'tool', messageID: 'm', id: 'call_1' } });
      expect(reply).toEqual({ decision: 'once' });
      opencode.outcome = 'succeeded';
      context.emit('session.execution.succeeded', {});
    };
    const result = await start(baseRun());
    expect(approvals).toHaveLength(1);
    expect(result.status).toBe('finished');
    expect(logs).toContain('OpenCode event stream dropped');
  });

  it('cancels input forms that no one can answer', async () => {
    opencode.script = async (context) => {
      opencode.emit('form.created', { form: { id: 'frm_1', sessionID: context.sessionID, title: 'Sign in', fields: [] } });
      await new Promise((resolve) => setTimeout(resolve, 100));
      context.emit('session.execution.succeeded', {});
    };
    await start(baseRun());
    expect(opencode.cancelledForms).toEqual(['frm_1']);
  });

  it('fails plainly when OpenCode does not start', async () => {
    provider.configure = (box) => {
      box.endpoints.set(4096, 'http://127.0.0.1:9');
      box.onExec = (command) => (command[0] === 'tail' ? { exitCode: 0, stdout: 'Error: bad config', stderr: '' } : command[0] === 'sh' ? { exitCode: 0, stdout: '', stderr: '' } : undefined);
    };
    const result = await start(baseRun(), undefined, { startTimeoutMs: 300 });
    expect(result.status).toBe('failed');
    expect(result.summary).toMatch(/OpenCode did not answer in time .* Its log ends with: Error: bad config/);
    expect(sandbox().stopped).toBe(true);
  });

  it('fails before making a sandbox when the model is not usable', async () => {
    const result = await start(baseRun({ model: { provider: 'openai-compatible', id: 'local-model' } }));
    expect(result).toMatchObject({ status: 'failed', summary: 'The run failed: An openai-compatible model needs a base URL.' });
    expect(provider.created).toHaveLength(0);
  });

  it('does nothing when the signal has already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await start(baseRun(), controller.signal);
    expect(result).toMatchObject({ status: 'stopped', summary: 'Stopped before it started.' });
    expect(provider.created).toHaveLength(0);
  });

  it('keeps going when onEvent throws', async () => {
    const harness = new OpencodeHarness({ sandboxes: provider, log: (message) => logs.push(message) });
    const result = await harness.run(baseRun(), {
      onEvent: () => {
        throw new Error('broken listener');
      },
      requestApproval: async () => ({ decision: 'allow_once' }),
      signal: new AbortController().signal,
    });
    expect(result.status).toBe('finished');
    expect(logs).toContain('onEvent threw');
  });
});
