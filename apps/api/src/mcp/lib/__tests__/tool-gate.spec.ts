import { describe, expect, it } from 'vitest';
import type { ToolRuleValue } from '../../../tool-rules/entities/tool-rule.entity.js';
import { RunToolGate } from '../tool-gate.js';

const WAITING = { content: [{ type: 'text' as const, text: 'waiting' }] };

function gate(rules: Record<string, ToolRuleValue>, own: boolean) {
  const held: string[] = [];
  const approvals = {
    hold: async ({ tool }: { tool: string }) => {
      held.push(tool);
      return WAITING;
    },
  };
  const gate = new RunToolGate({
    run: { id: 'r-1', workspaceId: 'w-1', startedBy: 'u-1', agentName: 'Claude Code', harness: 'claude-code' },
    rules,
    approvals: approvals as never,
    signal: new AbortController().signal,
    ownBranch: async () => own,
  });
  return { gate, held };
}

describe("a run's gate: open_pull_request from its own conversation's branch (contracts/github.md, \"The push rule\")", () => {
  it('runs with no rule set from its own branch, and asks for any other', async () => {
    const own = gate({}, true);
    expect(await own.gate.check('open_pull_request', false, { repo: 'acme/app', branch: 'otterflo/ENG-1-fix' })).toBeNull();
    const other = gate({}, false);
    expect(await other.gate.check('open_pull_request', false, { repo: 'acme/app', branch: 'feature' })).toEqual(WAITING);
    expect(other.held).toEqual(['open_pull_request']);
  });

  it('keeps a saved rule as it is: Ask still asks, Off refuses, even from its own branch', async () => {
    const ask = gate({ open_pull_request: 'ask' }, true);
    expect(await ask.gate.check('open_pull_request', false, {})).toEqual(WAITING);
    const workspaceAsk = gate({ '*': 'ask' }, true);
    expect(await workspaceAsk.gate.check('open_pull_request', false, {})).toEqual(WAITING);
    const off = gate({ open_pull_request: 'off' }, true);
    expect((await off.gate.check('open_pull_request', false, {}))?.isError).toBe(true);
  });

  it('leaves other tools to their rules: commenting still asks, watching runs', async () => {
    const { gate: g, held } = gate({}, true);
    expect(await g.check('comment_on_pull_request', false, {})).toEqual(WAITING);
    expect(await g.check('watch_pull_request', false, {})).toBeNull();
    expect(held).toEqual(['comment_on_pull_request']);
  });
});
