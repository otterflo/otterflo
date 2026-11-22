import { AGENTS, agentsWith, findAgent, findAgentWith } from '@otterflo/agent-registry';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_IMAGES, parseImages } from './coding/coding-agents.js';
import { parseEnv } from './env.js';
import { EventSink } from './events.js';
import { proxyRoute, storageTokens } from './kinds/harness-kind.js';
import type { RunContext } from './protocol.js';
import { MAX_HOLD_MS, RunSegment } from './segment.js';
import { addStep, stepCostCents } from './models/cost.js';
import { describeModelError, modelFor, RunError } from './models/model.js';
import { PRICES, ratesFor } from './models/prices.js';
import { redactInput } from './otterflo/redact.js';
import { approvalDetails, changedPaths, stepSummary, stepTitle } from './otterflo/titles.js';
import { ruleFor } from './otterflo/tools.js';
import { parseControlEntry, parseRunEntry } from './protocol.js';
import { finishSummary, interruptedMessage, withConflicts } from './worker.js';

const runId = '3f8e1c2a-0000-4000-8000-000000000001';
const text = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

describe('step titles and summaries', () => {
  it('says what the agent does in short, plain words', () => {
    expect(stepTitle('read_file', { path: '/General/notes/Q4 roadmap.md' })).toBe('Read Q4 roadmap.md');
    expect(stepTitle('read_file', { path: '/General/a.md', version: 2 })).toBe('Read a.md (version 2)');
    expect(stepTitle('write_file', { path: '/Marketing/plan.md' })).toBe('Save plan.md');
    expect(stepTitle('list_files', { path: '/' })).toBe('List the team folders');
    expect(stepTitle('search_files', { query: 'budget' })).toBe('Search for "budget"');
    expect(stepTitle('restore_version', { path: '/General/a.md', version: 1 })).toBe('Restore a.md to version 1');
    expect(stepTitle('create_task', { title: 'Draft launch emails' })).toBe('Create task "Draft launch emails"');
    expect(stepTitle('run_query', {}, 'Run a query')).toBe('Run a query');
    expect(stepTitle('run_query', {})).toBe('Run query');
  });

  it('sums up results', () => {
    expect(stepSummary('read_file', text({ path: '/General/a.md', version: 3 }))).toBe('Version 3');
    expect(stepSummary('write_file', text({ version: 4, created: false }))).toBe('Saved version 4');
    expect(stepSummary('write_file', text({ version: 1, created: true }))).toBe('Created version 1');
    expect(stepSummary('list_files', text({ entries: [1, 2] }))).toBe('2 items');
    expect(stepSummary('search_files', text({ matches: [1] }))).toBe('1 match');
    expect(stepSummary('search_files', text({ matches: [1, 2] }))).toBe('2 matches');
    expect(stepSummary('restore_version', text({ version: 5, restoredFrom: 2 }))).toBe('Restored version 2 as version 5');
    expect(stepSummary('anything', { content: [{ type: 'text', text: 'plain' }] })).toBe('Done');
  });

  it('writes the approval sentence and finds the changed files', () => {
    expect(approvalDetails('Otterflo', 'write_file', { path: '/General/plan.md' })).toBe('Otterflo wants to save /General/plan.md.');
    expect(approvalDetails('Otterflo', 'delete_file', { path: '/General/old.md' })).toBe('Otterflo wants to delete /General/old.md.');
    expect(approvalDetails('Otterflo', 'send_email', {}, 'Send an email')).toBe('Otterflo wants to use Send an email.');
    expect(changedPaths({ path: '/General/a.md' }, text({ path: '/General/A.md', version: 2 }))).toEqual(['/General/A.md', '/General/a.md']);
    expect(changedPaths({}, text({ note: 'nothing' }))).toEqual([]);
  });
});

describe('approval inputs', () => {
  it('removes secrets and cuts long values', () => {
    const input = redactInput({ path: '/a.md', apiKey: 'sk-1', nested: { password: 'p', ok: 1 }, content: 'x'.repeat(3000), list: Array.from({ length: 60 }, (_, i) => i) });
    expect(input.apiKey).toBe('[removed]');
    expect(input.nested).toEqual({ password: '[removed]', ok: 1 });
    expect(String(input.content)).toMatch(/… \(3000 characters in all\)$/);
    expect((input.list as unknown[]).length).toBe(51);
    expect(redactInput('just text')).toEqual({ value: 'just text' });
  });
});

describe('tool rules', () => {
  it("uses the tool's rule, then the workspace default, then read-only tools allowed", () => {
    expect(ruleFor('read_file', {}, { readOnlyHint: true })).toBe('allowed');
    expect(ruleFor('write_file', {}, { readOnlyHint: false })).toBe('ask');
    expect(ruleFor('mystery', {}, undefined)).toBe('ask');
    expect(ruleFor('write_file', { write_file: 'allowed' }, { readOnlyHint: false })).toBe('allowed');
    expect(ruleFor('read_file', { '*': 'ask' }, { readOnlyHint: true })).toBe('ask');
    expect(ruleFor('restore_version', { restore_version: 'off', '*': 'allowed' }, {})).toBe('off');
  });
});

describe('prices', () => {
  it('names a source and a date for every price', () => {
    for (const [model, price] of Object.entries(PRICES)) {
      expect(model).toMatch(/^[a-z-]+\/[\w.-]+$/);
      expect(price.source).toMatch(/^https:\/\//);
      expect(price.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('prices model calls, with long-context tiers and announced changes', () => {
    // claude-sonnet-5-5: $2 in, $10 out, $0.10 cached in, per million tokens.
    expect(stepCostCents('anthropic', 'claude-sonnet-5-5', { inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(300);
    expect(stepCostCents('anthropic', 'claude-sonnet-5-5', { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 1_000_000 })).toBeCloseTo(10);
    expect(stepCostCents('anthropic', 'claude-haiku-5-5', { inputTokens: 200_000, outputTokens: 0 })).toBeCloseTo(10);
    expect(stepCostCents('anthropic', 'claude-haiku-5-5', { inputTokens: 50_000, outputTokens: 0 })).toBeCloseTo(0.5);
    expect(ratesFor('google', 'gemini-4-carbon', 10, new Date('2026-11-30T12:00:00Z'))?.input).toBe(2);
    expect(ratesFor('google', 'gemini-4-carbon', 10, new Date('2026-12-01T00:00:00Z'))?.input).toBe(4);
    expect(stepCostCents('openai-compatible', 'llama3.3:70b', { inputTokens: 5, outputTokens: 5 })).toBeNull();
    const total = addStep({ inputTokens: 0, outputTokens: 0, costCents: 0 }, 'anthropic', 'claude-unknown', { inputTokens: 1, outputTokens: 1 });
    expect(total).toEqual({ inputTokens: 1, outputTokens: 1, costCents: null });
  });
});

describe('models', () => {
  const keys = { ANTHROPIC_API_KEY: 'sk-dev-anthropic', OPENAI_API_KEY: 'sk-dev-openai' };

  it("uses the workspace's key, then the development key, and refuses without one", () => {
    expect(modelFor({ provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: 'sk-ws', baseUrl: null }, keys)).toEqual({
      providerId: 'anthropic',
      modelId: 'claude-sonnet-5-5',
      apiKey: 'sk-ws',
    });
    expect(modelFor({ provider: 'openai', id: 'gpt-6.2-sol', apiKey: null, baseUrl: null }, keys)).toMatchObject({ apiKey: 'sk-dev-openai' });
    expect(modelFor({ provider: 'openai', id: 'gpt-6.2-sol', apiKey: 'k', baseUrl: 'https://proxy.example.com/v1' }, {})).toMatchObject({ url: 'https://proxy.example.com/v1' });
    expect(modelFor({ provider: 'openai-compatible', id: 'llama3.3:70b', apiKey: null, baseUrl: 'http://localhost:11434/v1' }, {})).toEqual({
      providerId: 'openai-compatible',
      modelId: 'llama3.3:70b',
      url: 'http://localhost:11434/v1',
      apiKey: 'none',
    });
    expect(() => modelFor({ provider: 'google', id: 'gemini-4-hydrogen', apiKey: null, baseUrl: null }, keys)).toThrow(RunError);
    expect(() => modelFor({ provider: 'mistral', id: 'x', apiKey: null, baseUrl: null }, {})).toThrow(/no Mistral key/);
  });

  it('says model errors plainly, without keys', () => {
    const model = { provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: 'sk-secret', baseUrl: null };
    expect(describeModelError({ statusCode: 401, message: 'invalid x-api-key' }, model)).toBe('Anthropic refused the key. Check the key under model providers.');
    expect(describeModelError({ statusCode: 429 }, model)).toMatch(/limiting requests/);
    expect(describeModelError(new Error('socket hang up\nstack'), model)).toBe('The call to Anthropic failed: socket hang up');
  });
});

describe('protocol', () => {
  it('reads run and control entries', () => {
    expect(parseRunEntry(['runId', runId])).toBe(runId);
    expect(parseRunEntry(['runId', 'nope'])).toBeNull();
    expect(parseControlEntry(['runId', runId, 'type', 'stop'])).toEqual({ runId, type: 'stop' });
    expect(
      parseControlEntry(['runId', runId, 'type', 'resume', 'approvalId', runId, 'decision', 'deny', 'message', ' Not now ', 'by', '{"userId":"u","name":"Priya Shah"}']),
    ).toEqual({ runId, type: 'resume', approvalId: runId, decision: 'deny', message: 'Not now', by: { userId: 'u', name: 'Priya Shah' } });
    expect(parseControlEntry(['runId', runId, 'type', 'resume', 'approvalId', runId, 'decision', 'maybe'])).toBeNull();
    expect(parseControlEntry(['runId', runId, 'type', 'resume', 'approvalId', runId, 'decision', 'allow_once', 'by', 'not json'])).toMatchObject({ by: null, message: null });
  });

  it('sums up a finished run', () => {
    expect(finishSummary('Updated the plan.\n\nDetails follow.', [])).toBe('Updated the plan.');
    expect(finishSummary('', ['/General/a.md'])).toBe('Done. Changed /General/a.md.');
    expect(finishSummary('', ['/a', '/b'])).toBe('Done. Changed 2 files.');
    expect(finishSummary('', [])).toBe('Done.');
    expect(finishSummary('x'.repeat(400), []).length).toBe(280);
    expect(withConflicts('Done.', [])).toBe('Done.');
    expect(withConflicts('Done.', ['/a.md'])).toBe('Done. Not saved, because someone else changed it during the run: /a.md.');
    expect(withConflicts('Done.', ['/a.md', '/b.md'])).toBe('Done. Not saved, because someone else changed them during the run: 2 files.');
  });

  it('reads hold and release, for calls the MCP server holds', () => {
    expect(parseControlEntry(['runId', runId, 'type', 'hold', 'approvalId', runId])).toEqual({ runId, type: 'hold', approvalId: runId });
    expect(parseControlEntry(['runId', runId, 'type', 'release', 'approvalId', runId])).toEqual({ runId, type: 'release', approvalId: runId });
    expect(parseControlEntry(['runId', runId, 'type', 'hold'])).toBeNull();
  });

  it('says what happens to a coding agent run when its worker stops', () => {
    expect(interruptedMessage('OpenCode', 0)).toBe(
      "The agent worker stopped while OpenCode was working on this run. Coding agents can't pick up where they left off yet, so start the run again.",
    );
    expect(interruptedMessage('Codex', 2)).toMatch(/The 2 files it changed were saved\.$/);
  });
});

describe('the time budget', () => {
  it('stops while the MCP server holds a call, for 10 minutes at most', () => {
    vi.useFakeTimers();
    try {
      const budget = { maxCostCents: 500, maxMinutes: 1 };
      const ctx = { run: { id: runId }, model: { provider: 'openai', id: 'gpt-6.2-sol' }, budget } as unknown as RunContext;
      const state = { runId, status: 'running' as const, owner: 'w', usage: { inputTokens: 0, outputTokens: 0, costCents: 0 }, pendingUsage: null, activeMs: 0, changedFiles: [], approval: null };
      const segment = new RunSegment(ctx, { type: 'start' }, state, new EventSink({ write: async () => {} }, runId), { wait: () => new Promise(() => {}) });
      vi.advanceTimersByTime(30_000);
      segment.held(runId, true);
      expect(segment.waiting).toBe(true);
      // Held for five minutes: the minute's budget is still half left.
      vi.advanceTimersByTime(5 * 60_000);
      expect(segment.signal.aborted).toBe(false);
      segment.held(runId, false);
      expect(segment.waiting).toBe(false);
      vi.advanceTimersByTime(29_000);
      expect(segment.signal.aborted).toBe(false);
      // A hold whose release never comes stops the clock for 10 minutes, then the clock runs again.
      segment.held('3f8e1c2a-0000-4000-8000-000000000002', true);
      vi.advanceTimersByTime(MAX_HOLD_MS);
      expect(segment.waiting).toBe(false);
      expect(segment.signal.aborted).toBe(false);
      vi.advanceTimersByTime(1_000);
      expect(segment.signal.aborted).toBe(true);
      expect(segment.stopReason()).toEqual({ kind: 'budget', limit: 'time' });
      segment.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('coding agents', () => {
  it('sends model calls to the provider with the workspace key, or the development key', () => {
    const keys = { ANTHROPIC_API_KEY: 'sk-dev-anthropic', OPENAI_API_KEY: 'sk-dev-openai' };
    expect(proxyRoute({ provider: 'anthropic', id: 'claude-sonnet-5-5', apiKey: 'sk-ws', baseUrl: null }, keys)).toEqual({
      api: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ws',
      model: 'claude-sonnet-5-5',
    });
    expect(proxyRoute({ provider: 'openai', id: 'gpt-6.2-sol', apiKey: null, baseUrl: null }, keys)).toEqual({
      api: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-dev-openai',
      model: 'gpt-6.2-sol',
    });
    expect(proxyRoute({ provider: 'mistral', id: 'mistral-large-4', apiKey: 'k', baseUrl: null })).toMatchObject({ api: 'openai', baseUrl: 'https://api.mistral.ai/v1' });
    expect(proxyRoute({ provider: 'openai-compatible', id: 'llama', apiKey: null, baseUrl: 'http://localhost:11434/v1' })).toEqual({
      api: 'openai',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: null,
      model: 'llama',
    });
    expect(() => proxyRoute({ provider: 'anthropic', id: 'x', apiKey: null, baseUrl: null }, {})).toThrow(/no Anthropic key/);
    expect(() => proxyRoute({ provider: 'google', id: 'gemini-4-hydrogen', apiKey: 'k', baseUrl: null })).toThrow(/can't use Google models/);
    expect(proxyRoute({ provider: 'anthropic', id: 'x', apiKey: 'k', baseUrl: null }, {}, 'http://127.0.0.1:9997').baseUrl).toBe('http://127.0.0.1:9997');
  });

  it('reuses a run storage token until it is close to expiring', async () => {
    let minted = 0;
    let lifeMs = 10 * 60_000;
    const token = storageTokens(async () => ({ token: `token-${++minted}`, expiresAt: new Date(Date.now() + lifeMs).toISOString() }));
    expect(await Promise.all([token(), token(), token()])).toEqual(['token-1', 'token-1', 'token-1']);
    expect(minted).toBe(1);
    lifeMs = 60_000;
    expect(await token()).toBe('token-1');
    // token-1 still had ten minutes; the next one has only one, so each call asks again.
    vi.useFakeTimers({ now: Date.now() + 9 * 60_000 });
    try {
      expect(await token()).toBe('token-2');
      expect(await token()).toBe('token-3');
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes images by harness id over the defaults', () => {
    expect(parseImages(undefined)).toEqual(DEFAULT_IMAGES);
    expect(parseImages('opencode=registry.example.com/opencode:2.3.2, nonsense')).toEqual({ ...DEFAULT_IMAGES, opencode: 'registry.example.com/opencode:2.3.2' });
  });
});

describe('environment and the agent registry', () => {
  it('needs the service token, Redis and Postgres, and names its consumer', () => {
    const env = parseEnv({ AGENTS_SERVICE_TOKEN: 'a-local-only-token', REDIS_URL: 'redis://localhost:4379', DATABASE_URL: 'postgres://x/y', OPENAI_API_KEY: '' });
    expect(env).toMatchObject({ API_INTERNAL_URL: 'http://localhost:4302', AGENTS_DB_SCHEMA: 'agents', AGENTS_CONCURRENCY: 4 });
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.consumer).toMatch(/^agents-/);
    expect(() => parseEnv({})).toThrow(/AGENTS_SERVICE_TOKEN/);
  });

  it('reads the same agent registry as the API, with plain string ids', () => {
    expect(findAgent('otterflo')).toMatchObject({ harness: 'otterflo', builtIn: true, enabled: true });
    expect(new Set(AGENTS.map((agent) => agent.id)).size).toBe(AGENTS.length);
    for (const agent of AGENTS) expect(agent.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  });

  it('turns a coding agent on only while a worker can run it', () => {
    expect(findAgent('opencode')!.enabled).toBe(false);
    expect(findAgentWith('opencode', [])!.enabled).toBe(false);
    expect(findAgentWith('opencode', ['opencode'])!.enabled).toBe(true);
    expect(findAgentWith('otterflo', [])!.enabled).toBe(true);
    expect(findAgentWith('nobody', ['nobody'])).toBeUndefined();
    expect(agentsWith(new Set(['codex'])).filter((agent) => agent.enabled).map((agent) => agent.id)).toEqual(['otterflo', 'codex']);
    // The registry itself never changes.
    expect(findAgent('codex')!.enabled).toBe(false);
  });

  it('needs the model proxy address to run coding agents in Docker', () => {
    const base = { AGENTS_SERVICE_TOKEN: 'a-local-only-token', REDIS_URL: 'redis://localhost:4379', DATABASE_URL: 'postgres://x/y' };
    expect(parseEnv(base)).toMatchObject({ SANDBOX_PROVIDER: 'none', SANDBOX_EGRESS: false, MODEL_PROXY_HOST: '127.0.0.1', MODEL_PROXY_PORT: 4310 });
    expect(() => parseEnv({ ...base, SANDBOX_PROVIDER: 'docker' })).toThrow(/MODEL_PROXY_URL/);
    expect(parseEnv({ ...base, SANDBOX_PROVIDER: 'docker', MODEL_PROXY_URL: 'http://models.otterflo.internal:4310/', SANDBOX_NETWORK: 'otterflo-sandbox' })).toMatchObject({
      MODEL_PROXY_URL: 'http://models.otterflo.internal:4310',
      SANDBOX_NETWORK: 'otterflo-sandbox',
    });
    expect(() => parseEnv({ ...base, SANDBOX_NETWORK: 'bad name!' })).toThrow(/SANDBOX_NETWORK/);
  });
});
