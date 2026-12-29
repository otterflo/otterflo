import type { ServerContext } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import type { LocalOutcome, LocalSession, McpApprovalsService } from '../../services/mcp-approvals.service.js';
import { type CardState, LocalToolGate, localOffMessage } from '../local-gate.js';
import { callDigest } from '../local-session.js';

const session: LocalSession = {
  workspaceId: 'w-1',
  userId: 'u-1',
  personName: 'Alex Morgan',
  connectionId: 'c-1',
  apiKeyId: null,
  agent: { id: 'claude-code', name: 'Claude Code', device: 'Alex’s Mac' },
  holdSeconds: 300,
};
const EXPIRES = new Date('2026-11-28T12:10:00Z');

function fakeApprovals(outcome: LocalOutcome = { status: 'waiting', approvalId: 'a-1', expiresAt: EXPIRES }, nobody = false) {
  const calls: string[] = [];
  const approvals = {
    nobodyAnswering: async () => nobody,
    createLocalCard: async (_s: LocalSession, tool: string, _args: unknown, _digest: string, card?: { title: string } | null) => {
      calls.push(card ? `card ${tool}: ${card.title}` : `card ${tool}`);
      return { approvalId: 'a-1', expiresAt: EXPIRES };
    },
    holdLocal: async (input: { approvalId: string; progress?: unknown }) => {
      calls.push(`hold ${input.approvalId}${input.progress ? ' with progress' : ''}`);
      return outcome;
    },
    answerLocal: async (_s: LocalSession, approvalId: string, answer: { decision: string }) => {
      calls.push(`answer ${approvalId} ${answer.decision}`);
      return answer.decision === 'deny' ? { status: 'denied', approvalId, message: null } : { status: 'allowed', approvalId };
    },
  } as unknown as McpApprovalsService;
  return { approvals, calls };
}

function gate(
  approvals: McpApprovalsService,
  options: {
    era?: 'legacy' | 'modern';
    form?: boolean;
    url?: boolean;
    rules?: Record<string, 'allowed' | 'ask' | 'off'>;
    rulesNow?: ConstructorParameters<typeof LocalToolGate>[0]['rulesNow'];
    describe?: ConstructorParameters<typeof LocalToolGate>[0]['describe'];
    callRules?: ConstructorParameters<typeof LocalToolGate>[0]['callRules'];
    onAnswered?: ConstructorParameters<typeof LocalToolGate>[0]['onAnswered'];
  } = {},
) {
  return new LocalToolGate({
    session,
    rules: options.rules ?? { write_file: 'ask', restore_version: 'off', read_file: 'allowed' },
    describe: options.describe,
    ...(options.rulesNow ? { rulesNow: options.rulesNow } : {}),
    ...(options.callRules ? { callRules: options.callRules } : {}),
    ...(options.onAnswered ? { onAnswered: options.onAnswered } : {}),
    approvals,
    signal: new AbortController().signal,
    era: options.era ?? 'modern',
    client: { form: options.form ?? false, url: options.url ?? false },
    codec: { mint: async (state: CardState) => `signed:${JSON.stringify(state)}` },
    cardUrl: (id) => `https://app.acme.example/w/acme/approvals/${id}`,
  });
}

const ctx = (extra: { state?: CardState; responses?: Record<string, unknown>; progressToken?: string } = {}) =>
  ({
    mcpReq: {
      requestState: () => extra.state,
      inputResponses: extra.responses,
      _meta: extra.progressToken ? { progressToken: extra.progressToken } : {},
      notify: async () => undefined,
    },
  }) as unknown as ServerContext;

const args = { path: '/General/plan.md', content: 'Hello' };

describe("a local session's rules", () => {
  it('refuses Off, runs Allowed, and asks for the rest', async () => {
    const { approvals, calls } = fakeApprovals();
    const local = gate(approvals);
    expect(local.isOff('restore_version')).toBe(true);
    expect(await local.check('restore_version', false, {})).toMatchObject({ isError: true });
    expect(await local.check('read_file', true, { path: '/a' })).toBeNull();
    const waiting = await local.check('write_file', false, args, ctx({ progressToken: 'p-1' }));
    expect(JSON.parse((waiting as { content: Array<{ text: string }> }).content[0]!.text)).toMatchObject({ status: 'waiting', approvalId: 'a-1' });
    expect(calls).toEqual(['card write_file', 'hold a-1 with progress']);
  });

  it('asks a 2026-07-28 client that draws forms in the terminal, and its answer lets that call run', async () => {
    const { approvals, calls } = fakeApprovals();
    const local = gate(approvals, { form: true });
    const asked = (await local.check('write_file', false, args, ctx())) as { resultType?: string; inputRequests?: Record<string, { method?: string }>; requestState?: string };
    expect(asked.inputRequests?.approval).toBeDefined();
    expect(asked.requestState).toContain('a-1');
    const state: CardState = { approvalId: 'a-1', digest: callDigest('write_file', args), expiresAt: EXPIRES.getTime() };
    expect(await local.check('write_file', false, args, ctx({ state, responses: { approval: { action: 'accept', content: { decision: 'allow_once' } } } }))).toBeNull();
    // The same answer for other arguments lets nothing through.
    expect(await local.check('write_file', false, { ...args, content: 'Changed' }, ctx({ state, responses: { approval: { action: 'accept', content: { decision: 'allow_once' } } } }))).toMatchObject({
      isError: true,
    });
    expect(await local.check('write_file', false, args, ctx({ state, responses: { approval: { action: 'decline' } } }))).toMatchObject({ isError: true });
    expect(calls).toEqual(['card write_file', 'answer a-1 allow_once', 'answer a-1 deny']);
  });

  it('refuses a call whose tool was turned off while its card waited, and tells nobody it went through', async () => {
    const heard: string[] = [];
    const asked = async (now: 'allowed' | 'ask' | 'off') => {
      const { approvals } = fakeApprovals({ status: 'allowed', approvalId: 'a-1' });
      const local = gate(approvals, { era: 'legacy', rulesNow: async () => ({ write_file: now }), onAnswered: (_args, { approvalId }) => heard.push(`${now} ${approvalId}`) });
      return local.check('write_file', false, args, ctx());
    };
    expect(await asked('off')).toEqual({ isError: true, content: [{ type: 'text', text: localOffMessage('write_file') }] });
    expect(heard).toEqual([]);
    expect([await asked('ask'), await asked('allowed')]).toEqual([null, null]);
    expect(heard).toEqual(['ask a-1', 'allowed a-1']);
  });

  it("sends a client that only opens links to the card's page, then waits on the card", async () => {
    const { approvals, calls } = fakeApprovals({ status: 'allowed', approvalId: 'a-1' });
    const local = gate(approvals, { url: true });
    const asked = (await local.check('write_file', false, args, ctx())) as { inputRequests?: Record<string, unknown> };
    expect(JSON.stringify(asked.inputRequests)).toContain('https://app.acme.example/w/acme/approvals/a-1');
    const state: CardState = { approvalId: 'a-1', digest: callDigest('write_file', args), expiresAt: EXPIRES.getTime() };
    expect(await local.check('write_file', false, args, ctx({ state, responses: { card: { action: 'accept' } } }))).toBeNull();
    expect(calls).toEqual(['card write_file', 'hold a-1']);
  });

  it('never elicits from a 2025-11-25 client, and answers at once when nobody has been answering', async () => {
    const legacy = fakeApprovals({ status: 'denied', approvalId: 'a-1', message: 'Not now.' });
    expect(await gate(legacy.approvals, { era: 'legacy', form: true }).check('write_file', false, args, ctx())).toMatchObject({ isError: true });
    expect(legacy.calls).toEqual(['card write_file', 'hold a-1']);
    const quiet = fakeApprovals(undefined, true);
    const answer = await gate(quiet.approvals).check('write_file', false, args, ctx());
    expect((answer as { content: Array<{ text: string }> }).content[0]!.text).toBe(
      'Nobody is answering approvals for Claude Code on Alex’s Mac right now, so write_file did not run.',
    );
    expect(quiet.calls).toEqual([]);
  });

  // contracts/product-api.md, "Pin, archive and delete".
  it("names the chat on delete_chat's card and in the terminal, and Full access never skips it", async () => {
    const { approvals, calls } = fakeApprovals();
    const describe = async (tool: string, input: Record<string, unknown>) =>
      tool !== 'delete_chat' ? null : input.chatId === 'gone' ? ('refused' as const) : { title: 'Delete “Q3 plan”, shared with 2 people', details: 'Claude Code wants to delete “Q3 plan” for everyone.' };
    const local = gate(approvals, { form: true, rules: { '*': 'allowed' }, describe });
    const asked = (await local.check('delete_chat', false, { chatId: 'c-1' }, ctx())) as { inputRequests?: Record<string, { params?: { message?: string } }> };
    expect(JSON.stringify(asked.inputRequests)).toContain('Otterflo: Delete “Q3 plan”, shared with 2 people? (delete_chat)');
    expect(calls).toEqual(['card delete_chat: Delete “Q3 plan”, shared with 2 people']);
    // No such chat (or not theirs to delete): nothing to ask about, and the tool refuses it itself.
    expect(await local.check('delete_chat', false, { chatId: 'gone' }, ctx())).toBeNull();
    // Other tools keep their usual words (and here, Full access).
    expect(await local.check('write_file', false, args, ctx())).toBeNull();
    expect(calls).toHaveLength(1);
  });

  // contracts/design.md, "Agents: the design tools"; contracts/agent-swarms.md, "Approvals".
  it('counts Always allow in the terminal as Allow once on a call that asks every time, and Off still holds', async () => {
    const { approvals, calls } = fakeApprovals();
    const card = { title: 'Delete the artboard “Story” from “Social posts”', details: 'Claude Code wants to delete the whole artboard “Story”.' };
    const callRules = async (tool: string) => (tool === 'design_delete_nodes' ? { alwaysAsk: true, card } : null);
    const input = { path: '/Marketing/Social posts', artboard: 'k3f9x2ab', oids: ['k3f9x2ab'] };
    const local = gate(approvals, { form: true, rules: { '*': 'allowed' }, callRules });
    const asked = (await local.check('design_delete_nodes', false, input, ctx())) as { inputRequests?: Record<string, unknown> };
    expect(JSON.stringify(asked.inputRequests)).toContain('Otterflo: Delete the artboard “Story” from “Social posts”? (design_delete_nodes)');
    const answer = (tool: string, args_: Record<string, unknown>) =>
      ctx({ state: { approvalId: 'a-1', digest: callDigest(tool, args_), expiresAt: EXPIRES.getTime() }, responses: { approval: { action: 'accept', content: { decision: 'always_allow' } } } });
    expect(await local.check('design_delete_nodes', false, input, answer('design_delete_nodes', input))).toBeNull();
    // A tool that asks by its rule keeps Always allow.
    expect(await gate(approvals, { form: true, callRules }).check('write_file', false, args, answer('write_file', args))).toBeNull();
    expect(calls).toEqual(['card design_delete_nodes: Delete the artboard “Story” from “Social posts”', 'answer a-1 allow_once', 'answer a-1 always_allow']);

    const off = gate(approvals, { form: true, rules: { design_delete_nodes: 'off' }, callRules });
    expect(await off.check('design_delete_nodes', false, input, ctx())).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('is turned off for you') }] });
    expect(calls).toHaveLength(3);
  });

  // contracts/agent-swarms.md, "Approvals": a local agent's start_helpers follows its connection's rule, with the start's own card.
  it("cards a local agent's start with what it would start, and refuses one that can't start before asking", async () => {
    const { approvals, calls } = fakeApprovals();
    const start = { title: 'Start 2 subagents?', details: 'Up to $3.00 and 30 minutes.', card: { kind: 'start', start: { helpers: [] }, forced: null } };
    const refusal = { isError: true, content: [{ type: 'text' as const, text: 'helpers must list 1 to 8 helpers.' }] };
    // Starts run by default (Auto): a connection in Ask before changes has start_helpers asking.
    const local = gate(approvals, {
      rules: { start_helpers: 'ask' },
      callRules: async (tool, input) => (tool !== 'start_helpers' ? null : Array.isArray(input.helpers) && input.helpers.length ? { card: start } : { refusal }),
    });
    expect(await local.check('start_helpers', false, { helpers: [] }, ctx())).toEqual(refusal);
    expect(calls).toEqual([]);
    const waiting = await local.check('start_helpers', false, { helpers: [{ title: 'Copy', instructions: 'Write it.' }] }, ctx());
    expect(JSON.parse((waiting as { content: Array<{ text: string }> }).content[0]!.text)).toMatchObject({ status: 'waiting' });
    expect(calls).toEqual(['card start_helpers: Start 2 subagents?', 'hold a-1']);
  });

  // contracts/routines.md, "A routine's own rules": the tool reads on that card what its person was asked about.
  it('says which card let a call through, with the very arguments of the call, and Always allow there counts as once', async () => {
    const heard: Array<{ input: object; approvalId: string; by: string }> = [];
    const onAnswered = (input: object, { approvalId, by }: { approvalId: string; by: string }) => heard.push({ input, approvalId, by });
    const callRules = async (tool: string, input: Record<string, unknown>) =>
      tool === 'update_routine' && input.mode === 'auto' ? { alwaysAsk: true, card: { title: 'Raise the limits of “Digest”', details: 'Claude Code wants to raise its mode.' } } : null;
    const rules = { '*': 'allowed' as const };
    const raise = { id: 'r-1', mode: 'auto' };

    // Held until the card's page answers.
    const held = fakeApprovals({ status: 'allowed', approvalId: 'a-1' });
    expect(await gate(held.approvals, { era: 'legacy', rules, callRules, onAnswered }).check('update_routine', false, raise, ctx())).toBeNull();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ approvalId: 'a-1', by: 'u-1' });
    expect(heard[0]!.input).toBe(raise);

    // Answered in the terminal.
    const { approvals, calls } = fakeApprovals();
    const terminal = gate(approvals, { form: true, rules, callRules, onAnswered });
    const answer = (decision: string) =>
      ctx({ state: { approvalId: 'a-1', digest: callDigest('update_routine', raise), expiresAt: EXPIRES.getTime() }, responses: { approval: { action: 'accept', content: { decision } } } });
    expect(await terminal.check('update_routine', false, raise, answer('always_allow'))).toBeNull();
    expect(calls).toEqual(['answer a-1 allow_once']);
    expect(heard).toHaveLength(2);
    expect(await terminal.check('update_routine', false, raise, answer('deny'))).toMatchObject({ isError: true });
    // Nobody was asked about a call that raises nothing.
    expect(await terminal.check('update_routine', false, { id: 'r-1', mode: 'accept_edits' }, ctx())).toBeNull();
    expect(heard).toHaveLength(2);
  });
});
