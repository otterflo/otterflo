import { describe, expect, it } from 'vitest';
import { remoteEventData } from '../remote-events.js';
import { MAC_MODEL, macIdOf, macModelFor, NAMED_WHERE, REMOTE_RUNNER_WHERE, RUN_WHERE_PATTERN, runnerIdOf, whereOf } from '../run-types.js';

const MAC = '3f8e1c2a-0000-4000-8000-0000000000aa';

describe("a person's Mac as where a run goes", () => {
  it('names a Mac as mac:<id>, apart from remote runners', () => {
    expect(macIdOf(`mac:${MAC.toUpperCase()}`)).toBe(MAC);
    expect(macIdOf(`runner:${MAC}`)).toBeNull();
    expect(runnerIdOf(`mac:${MAC}`)).toBeNull();
    expect(macIdOf('mac')).toBeNull();
    expect(macIdOf('mac:nope')).toBeNull();
    expect(macIdOf(undefined)).toBeNull();
    // Task runs, chat messages and routines take it; a routine then refuses it with 403.
    expect(RUN_WHERE_PATTERN.test(`mac:${MAC}`)).toBe(true);
    expect(NAMED_WHERE.test(`mac:${MAC}`)).toBe(true);
    expect(NAMED_WHERE.test(`runner:${MAC}`)).toBe(true);
    expect(NAMED_WHERE.test('docker')).toBe(false);
    expect(REMOTE_RUNNER_WHERE.test(`mac:${MAC}`)).toBe(false);
  });

  it('carries a Mac run on to the same Mac', () => {
    expect(whereOf({ kind: 'mac', runnerId: MAC, name: "Alex's Mac" })).toBe(`mac:${MAC}`);
    expect(whereOf({ kind: 'mac', runnerId: MAC, name: "Alex's Mac", plan: 'Your Google plan' })).toBe(`mac:${MAC}`);
    expect(whereOf({ kind: 'mac' })).toBeNull();
    expect(MAC_MODEL).toEqual({ provider: 'anthropic', id: 'default' });
  });

  it("records each Mac agent's model as its own CLI's default", () => {
    expect(macModelFor('claude-code')).toEqual({ provider: 'anthropic', id: 'default' });
    expect(macModelFor('codex')).toEqual({ provider: 'openai', id: 'default' });
    expect(macModelFor('antigravity')).toEqual({ provider: 'google', id: 'default' });
    expect(macModelFor(undefined)).toEqual(MAC_MODEL);
  });
});

describe("a Mac's events", () => {
  const task = { kind: 'task' as const, folder: '/Development/web', mac: true };

  it("stores a Mac's usage as the person's plan: tokens as reported, no money", () => {
    const finished = remoteEventData(
      'run.finished',
      { status: 'finished', usage: { inputTokens: 1200, outputTokens: 300, costCents: 412 }, changedFiles: ['/Development/web/a.md', '/Finance/b.md'] },
      task,
    );
    expect(finished).toEqual({
      status: 'finished',
      usage: { inputTokens: 1200, outputTokens: 300, costCents: 0 },
      changedFiles: ['/Development/web/a.md'],
      conflicts: [],
    });
    expect(remoteEventData('run.finished', { status: 'finished', usage: { inputTokens: -1, outputTokens: 'x' } }, task).usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      costCents: 0,
    });
    expect(remoteEventData('run.finished', { status: 'finished' }, task).usage).toEqual({ inputTokens: 0, outputTokens: 0, costCents: 0 });
    expect(remoteEventData('run.failed', { error: 'x', usage: { inputTokens: 5, outputTokens: 6, costCents: 9 } }, task)).toEqual({
      error: 'x',
      usage: { inputTokens: 5, outputTokens: 6, costCents: 0 },
    });
  });

  it("leaves a workspace runner's usage as it reports it", () => {
    const usage = { inputTokens: 1, outputTokens: 2, costCents: 3 };
    expect(remoteEventData('run.finished', { status: 'finished', usage }, { kind: 'chat', folder: null }).usage).toEqual(usage);
  });
});
