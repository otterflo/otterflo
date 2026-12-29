import { describe, expect, it } from 'vitest';
import type { ToolRuleValue } from '../../../tool-rules/entities/tool-rule.entity.js';
import { type CallRules, composeCallRules, offResult, offUnder, planLockedResult, ruleOfCall, RunToolGate, stricterRule } from '../tool-gate.js';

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

  it("comments on its own branch's pull request with no rule set, and asks for any other; watching runs", async () => {
    const own = gate({}, true);
    expect(await own.gate.check('comment_on_pull_request', false, { repo: 'acme/app', number: 12 })).toBeNull();
    expect(await own.gate.check('watch_pull_request', false, {})).toBeNull();
    const other = gate({}, false);
    expect(await other.gate.check('comment_on_pull_request', false, { repo: 'acme/app', number: 7 })).toEqual(WAITING);
    expect(other.held).toEqual(['comment_on_pull_request']);
    // Ask before changes writes its Ask out, so its own pull request asks too, as before Auto.
    const strict = gate({ comment_on_pull_request: 'ask' }, true);
    expect(await strict.gate.check('comment_on_pull_request', false, { number: 12 })).toEqual(WAITING);
  });
});

describe("a run's gate: calls whose rule isn't their tool's plain rule (contracts/agent-swarms.md, \"Approvals\")", () => {
  function ruled(rules: Record<string, ToolRuleValue>, callRules: CallRules) {
    const held: Array<{ tool: string; card?: unknown }> = [];
    const approvals = {
      hold: async ({ tool, card }: { tool: string; card?: unknown }) => {
        held.push({ tool, card });
        return WAITING;
      },
    };
    const gate = new RunToolGate({
      run: { id: 'r-1', workspaceId: 'w-1', startedBy: 'u-1', agentName: 'Claude Code', harness: 'claude-code' },
      rules,
      approvals: approvals as never,
      signal: new AbortController().signal,
      callRules,
    });
    return { gate, held };
  }
  const card = { title: 'Start 2 subagents?', details: 'Up to $3.00.', card: { kind: 'start', start: { helpers: [] }, forced: 'private_context' } };

  it('answers a refusal before anyone is asked', async () => {
    const refusal = { isError: true, content: [{ type: 'text' as const, text: '/General/x is outside /Engineering.' }], _meta: { otterflo: { error: 'scope_outside' } } };
    const { gate: g, held } = ruled({ '*': 'allowed' }, async () => ({ refusal }));
    expect(await g.check('start_helpers', false, {})).toEqual(refusal);
    expect(held).toEqual([]);
  });

  it('asks a start that always asks even under Full access, with its own card, and Off still holds', async () => {
    const always: CallRules = async (tool) => (tool === 'start_helpers' ? { alwaysAsk: true, card } : null);
    const full = ruled({ '*': 'allowed' }, always);
    expect(await full.gate.check('start_helpers', false, { helpers: [] })).toEqual(WAITING);
    expect(full.held).toEqual([{ tool: 'start_helpers', card }]);
    const off = ruled({ '*': 'allowed', start_helpers: 'off' }, always);
    expect((await off.gate.check('start_helpers', false, {}))?.isError).toBe(true);
    expect(off.held).toEqual([]);
  });

  it("follows another rule for a call: a follow-up run follows start_helpers', a plan file is Allowed", async () => {
    const rules: CallRules = async (tool, args) => {
      if (tool === 'message_helper') return { rule: 'ask' };
      if (tool === 'write_file' && args.path === '/My files/plans/Launch.md') return { rule: 'allowed' };
      return null;
    };
    const { gate: g, held } = ruled({ write_file: 'ask' }, rules);
    expect(await g.check('message_helper', false, { helper: 'DEV-13' })).toEqual(WAITING);
    expect(await g.check('write_file', false, { path: '/My files/plans/Launch.md' })).toBeNull();
    expect(await g.check('write_file', false, { path: '/General/notes.md' })).toEqual(WAITING);
    expect(held.map((entry) => entry.tool)).toEqual(['message_helper', 'write_file']);
  });

  it("reads ask_to_merge's rule under merge_pull_request: Off refuses and hides it", async () => {
    expect(offUnder({ merge_pull_request: 'off' }, 'ask_to_merge')).toBe(true);
    expect(offUnder({ '*': 'off' }, 'ask_to_merge')).toBe(true);
    expect(offUnder({ ask_to_merge: 'off' }, 'ask_to_merge')).toBe(false);
    const { gate: g } = ruled({ merge_pull_request: 'off' }, async () => null);
    expect(g.isOff('ask_to_merge')).toBe(true);
    // Without its card's rule, its key's Ask holds the call, as any Ask does.
    const asks = ruled({}, async () => null);
    expect(await asks.gate.check('ask_to_merge', false, {})).toEqual(WAITING);
  });

  it('tells who allowed a held call, with that call\'s own arguments', async () => {
    const heard: Array<[string, Record<string, unknown>, unknown]> = [];
    const approvals = {
      hold: async (input: { onAllowed?: (answered: { by: string; approvalId: string }) => void }) => {
        input.onAllowed?.({ by: 'u-1', approvalId: 'a-1' });
        return null;
      },
    };
    const gate = new RunToolGate({
      run: { id: 'r-1', workspaceId: 'w-1', startedBy: 'u-1', agentName: 'Claude Code', harness: 'claude-code' },
      rules: { start_helpers: 'ask' },
      approvals: approvals as never,
      signal: new AbortController().signal,
      onAnswered: (tool, args, answered) => heard.push([tool, args, answered]),
    });
    const args = { helpers: [] };
    expect(await gate.check('start_helpers', false, args)).toBeNull();
    expect(heard).toEqual([['start_helpers', args, { by: 'u-1', approvalId: 'a-1' }]]);
    expect(heard[0]![1]).toBe(args);
  });

  it('refuses a call whose tool was turned off while its card waited, whatever the answer', async () => {
    const asked = (now: Record<string, ToolRuleValue>, answer: typeof WAITING | null = null) =>
      new RunToolGate({
        run: { id: 'r-1', workspaceId: 'w-1', startedBy: 'u-1', agentName: 'Claude Code', harness: 'claude-code' },
        rules: { write_file: 'ask' },
        rulesNow: async () => now,
        approvals: { hold: async () => answer } as never,
        signal: new AbortController().signal,
      }).check('write_file', false, { path: '/General/a.md' });
    expect(await asked({ write_file: 'off' })).toEqual(offResult('write_file'));
    expect(await asked({ '*': 'off' })).toEqual(offResult('write_file'));
    for (const rule of ['ask', 'allowed'] as const) expect(await asked({ write_file: rule })).toBeNull();
    // A no stays what the person said.
    expect(await asked({ write_file: 'off' }, WAITING)).toEqual(WAITING);
  });
});

describe("a run's gate while it plans first (contracts/agent-runs.md, \"Plan first\")", () => {
  function planning(rules: Record<string, ToolRuleValue>, isPlanning = true) {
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
      planning: isPlanning,
    });
    return { gate, held };
  }

  it('lists the tools it gets once approved, and refuses the ones that change things, saying to propose a plan', async () => {
    const { gate, held } = planning({ restore_version: 'off' });
    expect(gate.isOff('write_file')).toBe(false);
    expect(gate.isOff('restore_version')).toBe(true);
    expect(await gate.check('write_file', false, { path: '/General/a.md' })).toEqual(planLockedResult('write_file'));
    // A tool of another server that writes is held back too, without a card.
    expect(await gate.check('linear_create_issue', false, {})).toEqual(planLockedResult('linear_create_issue'));
    expect(held).toEqual([]);
    expect(planLockedResult('write_file').content).toEqual([
      { type: 'text', text: 'write_file changes things, so it waits until the person approves your plan. Research with tools that only read, then call propose_plan with your plan.' },
    ]);
  });

  it('lets reads, posts, questions and propose_plan through while it plans', async () => {
    const { gate, held } = planning({});
    expect(await gate.check('read_file', true, { path: '/General/a.md' })).toBeNull();
    expect(await gate.check('web_search', true, { query: 'pricing pages' })).toBeNull();
    expect(await gate.check('post_message', false, { text: 'Reading the pricing files first.' })).toBeNull();
    expect(await gate.check('propose_plan', false, { summary: 'x', steps: ['y'] })).toBeNull();
    expect(held).toEqual([]);
  });

  it('never hides propose_plan nor makes a card for it, whatever the `*` rule says', async () => {
    for (const rule of ['off', 'ask'] as const) {
      const { gate, held } = planning({ '*': rule });
      expect(gate.isOff('propose_plan')).toBe(false);
      expect(await gate.check('propose_plan', false, {})).toBeNull();
      expect(held).toEqual([]);
    }
  });

  it('once the plan is approved, a change tool follows its rule again', async () => {
    const { gate, held } = planning({ write_file: 'ask' }, false);
    expect(await gate.check('write_file', false, {})).toEqual(WAITING);
    expect(held).toEqual(['write_file']);
  });
});

describe("a run's gate in Ask (contracts/agent-runs.md, \"Ask\")", () => {
  function asking(rules: Record<string, ToolRuleValue>, callRules?: CallRules) {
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
      asks: true,
      ...(callRules ? { callRules } : {}),
    });
    return { gate, held };
  }

  it("asks before every tool that changes something, whatever its rule allows, another server's included", async () => {
    const { gate, held } = asking({ write_file: 'allowed', '*': 'allowed' });
    expect(await gate.check('write_file', false, { path: '/General/a.md' })).toEqual(WAITING);
    expect(await gate.check('linear_create_issue', false, {})).toEqual(WAITING);
    // A per-call rule that would let it run (a follow-up following start_helpers') asks too.
    const followUp = asking({}, async (tool) => (tool === 'message_helper' ? { rule: 'allowed' } : null));
    expect(await followUp.gate.check('message_helper', false, {})).toEqual(WAITING);
    expect([...held, ...followUp.held]).toEqual(['write_file', 'linear_create_issue', 'message_helper']);
  });

  it('lets reads, posts and questions run as their rules say, and keeps Off', async () => {
    const { gate, held } = asking({ remember: 'off' });
    expect(await gate.check('read_file', true, {})).toBeNull();
    expect(await gate.check('web_fetch', true, { url: 'https://acme.example' })).toBeNull();
    expect(await gate.check('post_message', false, { text: 'Starting.' })).toBeNull();
    expect(await gate.check('ask_person', false, {})).toBeNull();
    expect(await gate.check('propose_plan', false, {})).toBeNull();
    expect((await gate.check('remember', false, {}))?.isError).toBe(true);
    expect(gate.isOff('remember')).toBe(true);
    expect(held).toEqual([]);
  });

  it("adds no card before a tool whose own card is the ask: ask_to_merge's", async () => {
    const { gate, held } = asking({}, async (tool) => (tool === 'ask_to_merge' ? { rule: 'allowed' } : null));
    expect(await gate.check('ask_to_merge', false, {})).toBeNull();
    expect(held).toEqual([]);
  });

  it('asks from its own branch too: open_pull_request runs there only with no rule set', async () => {
    const { gate, held } = asking({});
    expect(await gate.check('open_pull_request', false, { repo: 'acme/app', branch: 'otterflo/ENG-1-fix' })).toEqual(WAITING);
    expect(held).toEqual(['open_pull_request']);
  });
});

describe('rules made from more than one (contracts/model-routing.md, "Images")', () => {
  it('takes the strictest: Off over Ask over Allowed', () => {
    expect(stricterRule('allowed', 'allowed')).toBe('allowed');
    expect(stricterRule('allowed', 'ask')).toBe('ask');
    expect(stricterRule('ask', 'off')).toBe('off');
    expect(stricterRule('off', 'allowed')).toBe('off');
  });

  it('tries per-call rules in turn, the first that rules a call winning', async () => {
    const helpers: CallRules = async (tool) => (tool === 'start_helpers' ? { alwaysAsk: true } : null);
    const images: CallRules = async (tool) => (tool === 'generate_image' ? { rule: 'ask' } : null);
    const both = composeCallRules(null, helpers, undefined, images)!;
    expect(await both('start_helpers', {}, {})).toEqual({ alwaysAsk: true });
    expect(await both('generate_image', {}, {})).toEqual({ rule: 'ask' });
    expect(await both('write_file', {}, {})).toBeNull();
    expect(composeCallRules(null, undefined)).toBeUndefined();
  });

  it("rules a call as its gate would, without asking: a check's refusal, its rule, and a card already answered", () => {
    const rules: Record<string, ToolRuleValue> = { design_add_asset: 'allowed' };
    expect(ruleOfCall('design_add_asset', false, rules, null, false)).toEqual({ rule: 'allowed' });
    expect(ruleOfCall('design_add_asset', false, { design_add_asset: 'off' }, null, false)).toEqual({ rule: 'off' });
    // A run that read its person's own account asks before a write where others read...
    expect(ruleOfCall('design_add_asset', false, rules, { alwaysAsk: true }, false)).toEqual({ rule: 'ask' });
    // ...unless its person allowed this very call on a card that said so.
    expect(ruleOfCall('design_add_asset', false, rules, { alwaysAsk: true }, true)).toEqual({ rule: 'allowed' });
    // Off still holds.
    expect(ruleOfCall('design_add_asset', false, { design_add_asset: 'off' }, { alwaysAsk: true }, true)).toEqual({ rule: 'off' });
    expect(ruleOfCall('design_add_asset', false, rules, { refusal: { isError: true, content: [{ type: 'text', text: 'Not in your scope.' }] } }, true)).toEqual({ rule: 'off', refusal: 'Not in your scope.' });
  });
});
