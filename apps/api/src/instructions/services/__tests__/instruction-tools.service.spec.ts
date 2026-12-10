import type { CallToolResult } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { McpApprovalsService } from '../../../mcp/services/mcp-approvals.service.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import type { RunsService } from '../../../runs/services/runs.service.js';
import type { ToolRuleValue } from '../../../tool-rules/entities/tool-rule.entity.js';
import type { ToolRulesService } from '../../../tool-rules/services/tool-rules.service.js';
import type { ApplyInput, LayerState, TeamRef } from '../../lib/instruction-types.js';
import type { InstructionRequestsService } from '../instruction-requests.service.js';
import { type InstructionCaller, InstructionToolsService } from '../instruction-tools.service.js';
import type { InstructionsService } from '../instructions.service.js';

const WS = '5e1d2c3b-4a59-4687-9a0b-1c2d3e4f5a6b';
const SAM = '22222222-2222-4222-8222-222222222222';
const GENERAL: TeamRef = { id: 't-gen', name: 'General', key: 'GEN', rootId: 'r-gen', isGeneral: true };
const MARKETING: TeamRef = { id: 't-mkt', name: 'Marketing', key: 'MKT', rootId: 'r-mkt', isGeneral: false };
const FINANCE: TeamRef = { id: 't-fin', name: 'Finance', key: 'FIN', rootId: 'r-fin', isGeneral: false };

const layer = (scope: LayerState['scope'], content: string, version: number, team: TeamRef | null = null): LayerState => ({
  scope,
  team: team ? { id: team.id, name: team.name } : null,
  content,
  version,
  updatedAt: null,
  updatedBy: null,
});

function setup(options: { role?: 'owner' | 'member'; rules?: Record<string, ToolRuleValue>; run?: Partial<Run> | null; runTeam?: TeamRef | null; held?: CallToolResult | null } = {}) {
  const applied: Array<ApplyInput> = [];
  const asked: unknown[] = [];
  const held: unknown[] = [];
  const instructions = {
    teams: async () => ({ role: options.role ?? 'member', all: [GENERAL, FINANCE, MARKETING], mine: [GENERAL, MARKETING] }),
    stored: async (_ws: string, scope: 'workspace' | 'personal') => (scope === 'workspace' ? layer('workspace', 'Write in American English.', 3) : layer('personal', '', 0)),
    sessionFor: async () => ({ session: {}, writes: () => true }),
    teamLayer: async (_session: unknown, team: TeamRef) => ({ ...layer('team', `${team.name} notes.`, 5, team), node: null }),
    apply: async (input: ApplyInput) => {
      applied.push(input);
      return { version: 9, changed: true };
    },
  } as unknown as InstructionsService;
  const requests = {
    ask: async (input: unknown) => {
      asked.push(input);
      return { id: 'request-1', message: "Dana Brooks or another admin approves changes to the workspace's instructions. It waits in their Inbox; carry on." };
    },
  } as unknown as InstructionRequestsService;
  const rules = options.rules ?? {};
  const notices: unknown[] = [];
  const runs = {
    rulesFor: async () => rules,
    rulesOnceApproved: async () => rules,
    actionDone: (runId: string, notice: unknown) => notices.push({ runId, ...(notice as object) }),
  } as unknown as RunsService;
  const toolRules = { rulesFor: async () => rules } as unknown as ToolRulesService;
  const approvals = {
    hold: async (input: unknown) => {
      held.push(input);
      return options.held ?? null;
    },
  } as unknown as McpApprovalsService;
  const service = new InstructionToolsService(instructions, requests, runs, toolRules, approvals);
  const actor: Actor = { userId: SAM, name: 'Sam Taylor', email: 'sam@acme.example', image: null, apiKey: { id: 'key-1', name: 'Tests', workspaceId: WS }, activeWorkspaceId: WS };
  const run = options.run
    ? async () => ({ id: 'run-1', workspaceId: WS, startedBy: SAM, agent: { id: 'claude-code', name: 'Claude Code', harness: 'claude-code' }, routineId: null, writeScope: null, ...options.run }) as Run
    : null;
  const caller: InstructionCaller = { actor, agent: { id: 'claude-code', name: 'Claude Code' }, run, team: async () => options.runTeam ?? null, signal: new AbortController().signal };
  const tools = service.for(caller);
  return { tools, applied, asked, held, notices };
}

const body = (result: CallToolResult) => JSON.parse((result.content[0] as { text: string }).text);

describe('get_instructions', () => {
  it("gives the workspace's, the person's teams' and their own, each saying how it changes", async () => {
    const { tools } = setup();
    const { layers } = (await tools.get({})) as { layers: Array<LayerState & { change: string }> };
    // Changes run by default (Auto); a member's change to the workspace's own still asks its owners and admins.
    expect(layers.map((one) => [one.scope, one.team?.name ?? null, one.version, one.change])).toEqual([
      ['workspace', null, 3, 'asks'],
      ['team', 'General', 5, 'now'],
      ['team', 'Marketing', 5, 'now'],
      ['personal', null, 0, 'now'],
    ]);
    const owner = (await setup({ role: 'owner' }).tools.get({ scope: 'workspace' })) as { layers: Array<{ change: string }> };
    expect(owner.layers.map((one) => one.change)).toEqual(['now']);
    const strict = (await setup({ rules: { update_instructions: 'ask' } }).tools.get({})) as { layers: Array<{ change: string }> };
    expect(strict.layers.map((one) => one.change)).toEqual(['asks', 'asks', 'asks', 'now']);
  });

  it("keeps a task run to its team's, and says changes are off for a routine's run", async () => {
    const { tools } = setup({ run: { routineId: 'routine-1' }, runTeam: MARKETING, rules: { update_instructions: 'allowed' } });
    const { layers } = (await tools.get({})) as { layers: Array<LayerState & { change: string }> };
    expect(layers.map((one) => [one.scope, one.team?.name ?? null, one.change])).toEqual([
      ['workspace', null, 'off'],
      ['team', 'Marketing', 'off'],
      ['personal', null, 'now'],
    ]);
    await expect(tools.get({ team: 'General' })).rejects.toThrow("General isn't a team this run can reach.");
  });

  it("lets an owner name any team, and a member only their own", async () => {
    expect(((await setup({ role: 'owner' }).tools.get({ team: 'fin' })) as { layers: LayerState[] }).layers.map((one) => one.team?.name)).toEqual(['Finance']);
    await expect(setup().tools.get({ team: 'Finance' })).rejects.toThrow("Finance isn't a team you can reach.");
  });
});

describe('update_instructions', () => {
  it("changes the person's own at once, whatever the rule says, as them and their agent", async () => {
    const { tools, applied, asked } = setup({ rules: { update_instructions: 'ask' } });
    expect(body(await tools.update({ scope: 'personal', content: 'Short answers.', reason: 'Sam likes them.' }))).toEqual({ status: 'done', version: 9 });
    expect(applied[0]).toMatchObject({ scope: 'personal', userId: SAM, change: { content: 'Short answers.' }, baseVersion: 0, author: { userId: SAM, name: 'Sam Taylor', agent: { id: 'claude-code', name: 'Claude Code' } } });
    expect(asked).toEqual([]);
  });

  it("asks the owners and admins for a member's change to the workspace's, and answers waiting at once", async () => {
    const { tools, applied, asked } = setup();
    const answer = body(await tools.update({ scope: 'workspace', patch: [{ find: 'American', replace: 'plain American' }], reason: 'Clearer.' }));
    expect(answer).toEqual({ status: 'waiting', requestId: 'request-1', message: expect.stringContaining('It waits in their Inbox; carry on.') });
    expect(asked[0]).toMatchObject({ scope: 'workspace', before: 'Write in American English.', after: 'Write in plain American English.', baseVersion: 3 });
    expect(applied).toEqual([]);
  });

  it('applies at once when the rule allows it, and refuses when it is Off', async () => {
    const allowed = setup({ rules: { update_instructions: 'allowed' } });
    expect(body(await allowed.tools.update({ scope: 'team', team: 'MKT', content: 'Write for people.', reason: 'Our tone.' }))).toEqual({ status: 'done', version: 9 });
    expect(allowed.applied[0]).toMatchObject({ scope: 'team', team: { id: MARKETING.id }, baseVersion: 5 });
    const off = setup({ rules: { update_instructions: 'off' } });
    await expect(off.tools.update({ scope: 'personal', content: 'x', reason: 'y' })).rejects.toThrow('update_instructions is turned off in your rules');
  });

  it("changes a run's team or workspace Guide at once by default, and says so in the run with Undo", async () => {
    const owner = setup({ role: 'owner', run: {} });
    expect(body(await owner.tools.update({ scope: 'workspace', content: 'New.', reason: 'Why.' }))).toEqual({ status: 'done', version: 9 });
    expect(owner.held).toEqual([]);
    expect(owner.notices).toEqual([
      { runId: 'run-1', tool: 'update_instructions', text: "Changed the workspace's Guide", path: null, undo: { kind: 'instructions', scope: 'workspace', version: 3 } },
    ]);
    const member = setup({ run: {} });
    expect(body(await member.tools.update({ scope: 'team', team: 'Marketing', content: 'Write for people.', reason: 'Our tone.' }))).toEqual({ status: 'done', version: 9 });
    expect(member.notices).toEqual([{ runId: 'run-1', tool: 'update_instructions', text: 'Changed the Guide for Marketing', path: '/Marketing/AGENTS.md', undo: null }]);
    // A person's own instructions are theirs: no line in the run.
    const personal = setup({ run: {} });
    await personal.tools.update({ scope: 'personal', content: 'Short answers.', reason: 'Sam likes them.' });
    expect(personal.notices).toEqual([]);
  });

  it("holds an owner's run for their own card, then applies, or answers the card's refusal", async () => {
    const { tools, applied, held } = setup({ role: 'owner', run: {}, rules: { update_instructions: 'ask' } });
    expect(body(await tools.update({ scope: 'workspace', content: 'New.', reason: 'Why.' }))).toEqual({ status: 'done', version: 9 });
    expect(held[0]).toMatchObject({ run: { id: 'run-1', startedBy: SAM, agentName: 'Claude Code' }, tool: 'update_instructions' });
    expect(applied).toHaveLength(1);
    const refused: CallToolResult = { isError: true, content: [{ type: 'text', text: 'Sam Taylor said no.' }] };
    const denied = setup({ role: 'owner', run: {}, held: refused, rules: { update_instructions: 'ask' } });
    expect(await denied.tools.update({ scope: 'workspace', content: 'New.', reason: 'Why.' })).toBe(refused);
    expect(denied.applied).toEqual([]);
  });

  it("refuses a routine's run, a stale baseVersion, a find that doesn't match once, and both content and patch", async () => {
    await expect(setup({ run: { routineId: 'routine-1' } }).tools.update({ scope: 'workspace', content: 'x', reason: 'y' })).rejects.toThrow("A run a routine started can't change");
    const { tools } = setup();
    await expect(tools.update({ scope: 'workspace', content: 'x', baseVersion: 2, reason: 'y' })).rejects.toThrow('changed since version 2: they are at version 3 now');
    await expect(tools.update({ scope: 'workspace', patch: [{ find: 'Spanish', replace: 'x' }], reason: 'y' })).rejects.toThrow('nowhere');
    await expect(tools.update({ scope: 'workspace', content: 'x', patch: [{ find: 'a', replace: 'b' }], reason: 'y' })).rejects.toThrow('not both');
    await expect(tools.update({ scope: 'team', content: 'x', reason: 'y' })).rejects.toThrow('Name the team');
    await expect(tools.update({ scope: 'workspace', content: 'x'.repeat(8_001), reason: 'y' })).rejects.toThrow('at most 8,000 characters');
  });
});

describe('instructions while a run plans first (contracts/agent-runs.md, "Plan first")', () => {
  it('says how each layer changes once the plan is approved, with a note to put the changes in the plan', async () => {
    const { tools } = setup({ role: 'owner', run: { planStatus: 'planning' }, rules: { update_instructions: 'allowed' } });
    const answer = (await tools.get({})) as { layers: Array<LayerState & { change: string }>; note?: string };
    expect(answer.layers.map((one) => one.change)).toEqual(['now', 'now', 'now', 'now']);
    expect(answer.note).toBe("You plan first: nothing changes until your person approves your plan. `change` is what applies once they do, so put any instruction changes in your plan.");
    // Once its plan is approved, no note.
    expect(((await setup({ run: { planStatus: 'approved' } }).tools.get({})) as { note?: string }).note).toBeUndefined();
  });

  it('changes nothing while the run plans, its person\'s own notes included, and says the change waits for the plan', async () => {
    const { tools, applied, asked, held } = setup({ role: 'owner', run: { planStatus: 'planning' }, rules: { update_instructions: 'allowed' } });
    for (const scope of ['personal', 'team', 'workspace'] as const) {
      await expect(tools.update({ scope, ...(scope === 'team' ? { team: 'MKT' } : {}), content: 'x', reason: 'y' })).rejects.toThrow(
        'update_instructions changes things, so it waits until the person approves your plan. Research with tools that only read, then call propose_plan with your plan.',
      );
    }
    expect([applied, asked, held]).toEqual([[], [], []]);
  });
});
