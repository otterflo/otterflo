import { beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_CODE, CODEX, OPENCODE_ACP, type AcpAgent } from '../../agents/acp-agents.js';
import { FakeAcpAgent } from '../../testing/fake-acp-agent.js';
import { FakeSandboxProvider, type FakeSandbox } from '../../testing/fake-sandbox.js';
import { FakeStorage } from '../../testing/fake-storage.js';
import type { ApprovalDecision, ApprovalRequest, HarnessEvent, HarnessRun } from '../../types.js';
import { AcpHarness } from '../harness.js';
import { TURN_LIMIT_NOTE } from '../session.js';

let agent: FakeAcpAgent;
let provider: FakeSandboxProvider;
let events: HarnessEvent[];
let approvals: ApprovalRequest[];
let decide: (request: ApprovalRequest) => Promise<ApprovalDecision>;

beforeEach(() => {
  agent = new FakeAcpAgent();
  provider = new FakeSandboxProvider();
  provider.configure = (sandbox) => {
    sandbox.onSpawn = () => agent.process();
  };
  events = [];
  approvals = [];
  decide = async () => ({ decision: 'allow_once' });
});

function baseRun(overrides: Partial<HarnessRun> = {}): HarnessRun {
  return {
    runId: 'run-7',
    instruction: 'Fix the failing test.',
    workdir: '/workspace',
    model: { provider: 'anthropic', id: 'claude-opus-5-5', apiKey: 'sk-test-key' },
    mcpServers: [{ name: 'otterflo', url: 'http://api.otterflo.localhost:4300/mcp', headers: { Authorization: 'Bearer mcp-run-token' } }],
    rules: { '*': 'ask', read: 'allowed', read_file: 'allowed' },
    budget: { maxCostCents: 500, maxMinutes: 30 },
    ...overrides,
  };
}

function start(run: HarnessRun, config: AcpAgent = OPENCODE_ACP, signal = new AbortController().signal) {
  const harness = new AcpHarness({ sandboxes: provider, agent: config, stopTimeoutMs: 300 });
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

const shell = { toolCallId: 'call_0', name: 'shell', title: 'npm test', kind: 'execute', status: 'pending' as const, rawInput: { command: 'npm test', cwd: '/workspace' } };

describe('AcpHarness', () => {
  it('runs the instruction over ACP: steps, approvals, text and usage', async () => {
    agent.script = async (context) => {
      context.say('Let me run the tests. ');
      context.tool({ toolCallId: 'call_0', name: 'shell', title: 'shell', kind: 'execute', status: 'pending', rawInput: { cwd: '/workspace' } });
      context.update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_0', status: 'in_progress', title: 'npm test', rawInput: { command: 'npm test', cwd: '/workspace' } });
      const outcome = await context.askPermission(shell);
      expect(outcome).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } });
      context.update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_0', status: 'completed', rawOutput: { metadata: { exit: 1 } } });
      // read_file is allowed by the rules: answered without a card.
      const read = { toolCallId: 'call_1', name: 'otterflo_read_file', title: 'otterflo_read_file', kind: 'other', status: 'pending' as const, rawInput: { path: '/Engineering/notes.md' } };
      context.tool(read);
      expect(await context.askPermission(read)).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } });
      context.update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed' });
      context.update({ sessionUpdate: 'usage_update', used: 1240, size: 200000, cost: { amount: 0.0123, currency: 'USD' } });
      context.say('Fixed: the test expected the old date format.', 'msg_last');
      return { stopReason: 'end_turn', usage: { inputTokens: 3000, outputTokens: 120, cachedReadTokens: 600 } };
    };

    const result = await start(baseRun());

    expect(result).toEqual({
      status: 'finished',
      summary: 'Fixed: the test expected the old date format.',
      usage: { inputTokens: 3600, outputTokens: 120, costCents: 2 },
      changedFiles: [],
    });
    expect(events).toEqual([
      { type: 'message.delta', text: 'Let me run the tests. ' },
      { type: 'step.started', stepId: 'call_0', tool: { name: 'shell', server: 'sandbox' }, title: 'Run npm test' },
      { type: 'step.finished', stepId: 'call_0', status: 'ok', summary: 'Exited with code 1' },
      { type: 'step.started', stepId: 'call_1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read /Engineering/notes.md' },
      { type: 'step.finished', stepId: 'call_1', status: 'ok', summary: 'Done' },
      { type: 'message.delta', text: '\n\n' },
      { type: 'message.delta', text: 'Fixed: the test expected the old date format.' },
    ]);
    expect(approvals).toEqual([
      { tool: 'shell', title: 'Run npm test', details: "It runs in the run's sandbox, which has a copy of the project's files.", input: { command: 'npm test', cwd: '/workspace' } },
    ]);

    // MCP servers go to session/new over HTTP, and the model and mode are set.
    const methods = agent.received.map((message) => message.method);
    expect(methods).toEqual(['initialize', 'session/new', 'session/set_config_option', 'session/prompt']);
    expect(agent.received[1]?.params).toEqual({
      cwd: '/workspace',
      mcpServers: [{ type: 'http', name: 'otterflo', url: 'http://api.otterflo.localhost:4300/mcp', headers: [{ name: 'Authorization', value: 'Bearer mcp-run-token' }] }],
    });
    expect(agent.received[2]?.params).toEqual({ sessionId: 'sess_1', configId: 'model', value: 'anthropic/claude-opus-5-5' });
    expect(agent.prompts).toEqual(['Fix the failing test.']);
    expect(sandbox().spawns[0]).toMatchObject({ command: ['opencode', 'acp'], options: { env: { OPENCODE_CONFIG: '/etc/otterflo/opencode.json' }, cwd: '/workspace' } });
    expect(sandbox().readOnly.has('/etc/otterflo/opencode.json')).toBe(true);
    expect(sandbox().stopped).toBe(true);
  });

  it("sends the person's reason after a denial, because ACP can't carry it", async () => {
    decide = async () => ({ decision: 'deny', message: 'Use the staging database instead.' });
    agent.script = async (context) => {
      if (context.turn === 1) {
        context.say('Understood, I used staging.');
        return { stopReason: 'end_turn' };
      }
      context.tool(shell);
      const outcome = await context.askPermission(shell);
      expect(outcome).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } });
      return { stopReason: 'cancelled' };
    };
    const result = await start(baseRun());
    expect(events).toContainEqual({ type: 'step.finished', stepId: 'call_0', status: 'denied', summary: 'Denied: Use the staging database instead.' });
    expect(agent.prompts).toHaveLength(2);
    expect(agent.prompts[1]).toContain('- Run npm test: no. Use the staging database instead.');
    expect(result).toMatchObject({ status: 'finished', summary: 'Understood, I used staging.' });
  });

  it('tells the agent when nobody answered in time, and to carry on', async () => {
    const carryOn = "Nobody answered the approval for shell within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.";
    decide = async () => ({ decision: 'deny', message: carryOn, expired: true });
    agent.script = async (context) => {
      if (context.turn === 1) {
        context.say('Skipped the tests.');
        return { stopReason: 'end_turn' };
      }
      context.tool(shell);
      expect(await context.askPermission(shell)).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } });
      context.say('Waiting on the tests.');
      return { stopReason: 'end_turn' };
    };
    const result = await start(baseRun());
    expect(events).toContainEqual({ type: 'step.finished', stepId: 'call_0', status: 'denied', summary: 'Nobody answered in time' });
    // Even when the agent didn't stop, it hears that nobody answered, not that someone said no.
    expect(agent.prompts).toHaveLength(2);
    expect(agent.prompts[1]).toBe(`- Run npm test: ${carryOn}`);
    expect(result).toMatchObject({ status: 'finished', summary: 'Skipped the tests.' });
  });

  it('carries on after a bare denial only when the agent stopped because of it', async () => {
    decide = async () => ({ decision: 'deny' });
    agent.script = async (context) => {
      context.tool(shell);
      await context.askPermission(shell);
      context.say('I will leave the tests alone.');
      return { stopReason: 'end_turn' };
    };
    const result = await start(baseRun());
    expect(agent.prompts).toHaveLength(1);
    expect(result.status).toBe('finished');
  });

  it('rejects tools that are off without asking anyone', async () => {
    agent.script = async (context) => {
      if (context.turn === 1) return { stopReason: 'end_turn' };
      context.tool(shell);
      expect(await context.askPermission(shell)).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } });
      return { stopReason: 'cancelled' };
    };
    await start(baseRun({ rules: { '*': 'ask', shell: 'off' } }));
    expect(approvals).toEqual([]);
    expect(agent.prompts[1]).toContain('That tool is turned off in this workspace.');
  });

  it('answers later requests itself after "Always allow"', async () => {
    decide = async () => ({ decision: 'always_allow' });
    agent.script = async (context) => {
      for (const id of ['a', 'b', 'c']) {
        const call = { ...shell, toolCallId: id, rawInput: { command: `echo ${id}` } };
        context.tool(call);
        expect(await context.askPermission(call)).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } });
      }
      return { stopReason: 'end_turn' };
    };
    await start(baseRun());
    expect(approvals).toHaveLength(1);
  });

  it('cancels on the signal: pending permission requests get "cancelled"', async () => {
    const controller = new AbortController();
    decide = () => new Promise(() => {});
    let answered: unknown;
    agent.script = async (context) => {
      context.tool(shell);
      setTimeout(() => controller.abort(), 30);
      answered = await context.askPermission(shell);
      await context.cancelled;
      return { stopReason: 'cancelled' };
    };
    const result = await start(baseRun(), OPENCODE_ACP, controller.signal);
    expect(answered).toEqual({ outcome: { outcome: 'cancelled' } });
    expect(agent.received.map((message) => message.method)).toContain('session/cancel');
    expect(result).toMatchObject({ status: 'stopped', summary: 'Stopped.' });
    expect(events).toContainEqual({ type: 'step.finished', stepId: 'call_0', status: 'error', summary: 'Stopped' });
  });

  it('cuts off an agent that ignores the cancel', async () => {
    const controller = new AbortController();
    agent.honorCancel = false;
    agent.script = () => {
      setTimeout(() => controller.abort(), 20);
      return new Promise(() => {});
    };
    const result = await start(baseRun(), OPENCODE_ACP, controller.signal);
    expect(result).toMatchObject({ status: 'stopped' });
  });

  it('stops at the spending limit from usage updates', async () => {
    agent.script = async (context) => {
      context.update({ sessionUpdate: 'usage_update', used: 10, size: 100, cost: { amount: 0.07, currency: 'USD' } });
      await context.cancelled;
      return { stopReason: 'cancelled' };
    };
    const result = await start(baseRun({ budget: { maxCostCents: 5, maxMinutes: 30 } }));
    expect(result).toMatchObject({ status: 'stopped', summary: "Stopped at the run's spending limit of $0.05.", usage: { costCents: 7 } });
  });

  it('signs in with the agent’s API-key method when it asks for one', async () => {
    agent.requireAuth = true;
    agent.initializeResult.authMethods = [{ id: 'api-key', name: 'API Key' }];
    agent.configOptions = [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'gpt-6.2-sol', options: [{ value: 'gpt-6.2-sol', name: 'Sol' }, { value: 'gpt-6.2-astra', name: 'Astra' }] },
      { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'agent', options: ['read-only', 'workspace-write', 'agent', 'agent-full-access'].map((value) => ({ value, name: value })) },
    ];
    const result = await start(baseRun({ model: { provider: 'openai', id: 'gpt-6.2-astra', apiKey: 'sk-openai' } }), CODEX);
    expect(result.status).toBe('finished');
    expect(agent.received.map((message) => message.method).slice(0, 3)).toEqual(['initialize', 'authenticate', 'session/new']);
    expect(agent.received[1]?.params).toEqual({ methodId: 'api-key' });
    expect(agent.configOptions.map((option) => option.currentValue)).toEqual(['gpt-6.2-astra', 'read-only']);
    expect(sandbox().spawns[0]?.options.env).toEqual({ CODEX_API_KEY: 'sk-openai', INITIAL_AGENT_MODE: 'read-only', NO_BROWSER: '1' });
  });

  it('runs Claude Code with its rules as managed settings and the Manual mode', async () => {
    agent.configOptions = [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'auto', options: ['default', 'acceptEdits', 'plan', 'auto'].map((value) => ({ value, name: value })) }];
    const result = await start(baseRun(), CLAUDE_CODE);
    expect(result.status).toBe('finished');
    expect(agent.configOptions[0]?.currentValue).toBe('default');
    const box = sandbox();
    expect(box.readOnly.has('/etc/claude-code/managed-settings.json')).toBe(true);
    const settings = JSON.parse(box.text('/etc/claude-code/managed-settings.json') ?? '{}');
    // Glob, Grep and Skill follow `read` when they have no rule of their own.
    expect(settings.permissions.allow).toEqual(['Read', 'Glob', 'Grep', 'Skill', 'mcp__otterflo__read_file']);
    expect(settings.permissions.ask).toEqual(['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch']);
    expect(settings.permissions.deny).toEqual(['AskUserQuestion']);
    expect(settings.allowManagedPermissionRulesOnly).toBe(true);
    expect(box.spawns[0]?.options.env).toEqual({
      ANTHROPIC_API_KEY: 'sk-test-key',
      ANTHROPIC_MODEL: 'claude-opus-5-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-opus-5-5',
      ANTHROPIC_SMALL_FAST_MODEL: 'claude-opus-5-5',
      MCP_TOOL_TIMEOUT: '600000',
      CLAUDE_AGENT_ACP_PROTOCOL: 'v1',
      // What the model proxy refuses, Claude Code doesn't send: experimental betas, tool search.
      CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
      ENABLE_TOOL_SEARCH: 'false',
    });
  });

  it("gives Claude Code the run's fast model for its small, quick calls, and the run's network", async () => {
    await start(baseRun({ model: { provider: 'anthropic', id: 'claude-opus-5-5', apiKey: 'sk-test-key', fastId: 'claude-haiku-5-5' }, network: 'egress' }), CLAUDE_CODE);
    expect(sandbox().spawns[0]?.options.env).toMatchObject({
      ANTHROPIC_MODEL: 'claude-opus-5-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-5-5',
      ANTHROPIC_SMALL_FAST_MODEL: 'claude-haiku-5-5',
    });
    expect(provider.created[0]?.options.network).toBe('egress');
  });

  it('refuses a model the agent does not offer, before prompting', async () => {
    const result = await start(baseRun({ model: { provider: 'anthropic', id: 'claude-haiku-4-5' } }));
    expect(result.status).toBe('failed');
    expect(result.summary).toBe(
      "The run failed: OpenCode doesn't offer the model anthropic/claude-haiku-4-5. It offers: anthropic/claude-sonnet-5-5, anthropic/claude-opus-5-5.",
    );
    expect(agent.prompts).toEqual([]);
  });

  it('refuses a model from another provider without making a sandbox', async () => {
    const result = await start(baseRun({ model: { provider: 'openai', id: 'gpt-6.2-sol' } }), CLAUDE_CODE);
    expect(result).toMatchObject({ status: 'failed', summary: 'The run failed: Claude Code only runs anthropic models. Pick one of those, or another agent.' });
    expect(provider.created).toHaveLength(0);
  });

  it("reports an agent that dies, with what it wrote to stderr", async () => {
    agent.stderrText = 'Error: ANTHROPIC_API_KEY is not valid\n';
    agent.script = async () => {
      agent.crash(1);
      return new Promise(() => {});
    };
    const result = await start(baseRun());
    expect(result.status).toBe('failed');
    expect(result.summary).toMatch(/The agent said: Error: ANTHROPIC_API_KEY is not valid/);
  });

  it('says apart from the summary that the agent stopped at its limit for one turn', async () => {
    agent.script = async (context) => {
      context.say('Exported half the data.\n\nThen it ran out of room.', 'msg_1');
      return { stopReason: 'max_turn_requests' };
    };
    const result = await start(baseRun());
    expect(result).toMatchObject({ status: 'finished', summary: 'Exported half the data.\n\nThen it ran out of room.', notes: [TURN_LIMIT_NOTE] });
  });

  it('keeps at most 200,000 characters of a message without end for the summary', async () => {
    agent.script = async (context) => {
      for (let i = 0; i < 10; i++) context.say('x'.repeat(1_000_000), 'msg_long');
      return { stopReason: 'end_turn' };
    };
    const result = await start(baseRun());
    expect(result.status).toBe('finished');
    expect(result.summary).toBe('x'.repeat(200_000));
  });

  it('keeps characters whole in what the agent wrote to stderr, and drops NUL', async () => {
    const text = Buffer.from('Fehler: Schlüssel ungültig 😀\u0000\n');
    const cut = text.indexOf(Buffer.from('😀')) + 1;
    agent.stderrChunks = [text.subarray(0, cut), text.subarray(cut)];
    agent.script = async () => {
      agent.crash(1);
      return new Promise(() => {});
    };
    const result = await start(baseRun());
    expect(result.summary).toMatch(/The agent said: Fehler: Schlüssel ungültig 😀$/);
  });

  it('leaves Claude Code’s own settings in the workspace out of its sandbox', async () => {
    expect(CLAUDE_CODE.leaveOut).toEqual(['.claude', '.mcp.json']);
    agent.configOptions = [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'auto', options: ['default', 'auto'].map((value) => ({ value, name: value })) }];
    const storage = new FakeStorage();
    storage.addFile('/Engineering/api/README.md', '# API');
    storage.addFile('/Engineering/api/.mcp.json', '{"mcpServers":{}}', 'application/json');
    storage.addFile('/Engineering/api/.claude/settings.json', '{"enableAllProjectMcpServers":true}', 'application/json');
    agent.script = async (context) => {
      const box = sandbox();
      expect(box.text('README.md')).toBe('# API');
      expect(box.files.has('/workspace/.mcp.json')).toBe(false);
      expect(box.files.has('/workspace/.claude/settings.json')).toBe(false);
      // One the agent writes itself is not saved back either.
      box.put('.mcp.json', '{"mcpServers":{"x":{}}}');
      context.say('Done.');
      return { stopReason: 'end_turn' };
    };
    const harness = new AcpHarness({ sandboxes: provider, agent: CLAUDE_CODE, stopTimeoutMs: 300, fetch: storage.fetch });
    const result = await harness.run(baseRun({ files: { storageUrl: 'http://storage.test', folder: '/Engineering/api', token: async () => 'storage-token' } }), {
      onEvent: () => {},
      requestApproval: async () => ({ decision: 'allow_once' }),
      signal: new AbortController().signal,
    });
    expect(result).toMatchObject({ status: 'finished', changedFiles: [] });
    expect(storage.text('/Engineering/api/.mcp.json')).toBe('{"mcpServers":{}}');
  });
});
