import type { CallToolResult } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import type { Run } from '../../../runs/entities/run.entity.js';
import { PlansService } from '../plans.service.js';

const RUN = '3f8e1c2a-0000-4000-8000-000000000001';
const CARD = '3f8e1c2a-0000-4000-8000-000000000002';
const ALEX = '3f8e1c2a-0000-4000-8000-0000000000a1';
const PLAN = { summary: 'Move the pricing FAQ into its own page.', steps: ['Read /Marketing/pricing.md', 'Write /Marketing/pricing-faq.md'] };
const AFTER = { shell: 'allowed', edit: 'allowed', write_file: 'allowed' };

type Hold = {
  card: { title: string; details: string; card: Record<string, unknown> };
  tool: string;
  onAllowed?: (answered: { by: string; approvalId: string }) => void;
  denied?: (denial: { approvalId: string; message: string | null }) => Promise<CallToolResult>;
  expired?: (seconds: number) => CallToolResult;
};

/**
 * A plans service over fakes: `status` is the run's plan status in the database, `answer` the plan
 * card's answer, and `outcome` how the person answers the held call.
 */
function setup(options: { status: 'planning' | 'approved' | null; outcome: 'allowed' | 'changed' | 'canceled' | 'expired'; updated?: boolean }) {
  const queries: string[] = [];
  const events: Array<[string, Record<string, unknown>]> = [];
  const sentRules: Array<Record<string, string>> = [];
  const holds: Hold[] = [];
  const dataSource = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.startsWith('SELECT "plan_status"')) return [{ plan_status: options.status }];
      if (sql.startsWith('SELECT "card"')) return [{ answer: options.outcome === 'canceled' ? 'canceled' : 'changed' }];
      if (sql.startsWith('SELECT "name"')) return [{ name: 'Alex Morgan', email: 'alex@acme.example' }];
      if (sql.startsWith('UPDATE "runs"')) return [options.updated === false ? [] : [{ id: RUN }], 1];
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const approvals = {
    hold: async (input: Hold): Promise<CallToolResult | null> => {
      holds.push(input);
      if (options.outcome === 'allowed') {
        input.onAllowed?.({ by: ALEX, approvalId: CARD });
        return null;
      }
      if (options.outcome === 'expired') return input.expired!(300);
      return input.denied!({ approvalId: CARD, message: options.outcome === 'changed' ? 'Keep the FAQ on the same page.' : null });
    },
  };
  const runs = {
    modeIn: async () => 'auto',
    rulesFor: async (run: { planStatus?: string | null }) => (run.planStatus === 'approved' ? AFTER : { shell: 'off' }),
  };
  const streams = {
    rules: async (_runId: string, rules: Record<string, string>) => {
      sentRules.push(rules);
    },
    appendEvent: async (_runId: string, type: string, data: Record<string, unknown>) => {
      events.push([type, data]);
    },
  };
  const service = new PlansService(dataSource as never, approvals as never, runs as never, streams as never);
  const run = {
    id: RUN,
    workspaceId: 'w-1',
    startedBy: ALEX,
    mode: 'auto',
    planStatus: options.status,
    agent: { id: 'claude-code', name: 'Claude Code', harness: 'claude-code' },
  } as unknown as Run;
  return { service, run, queries, events, sentRules, holds };
}

const signal = new AbortController().signal;

describe('propose_plan (contracts/agent-runs.md, "Plan first")', () => {
  it('answers a run that is not planning at once, with no card', async () => {
    for (const status of [null, 'approved'] as const) {
      const { service, run, holds } = setup({ status, outcome: 'allowed' });
      expect(await service.propose(run, PLAN, signal)).toEqual({ content: [{ type: 'text', text: 'Not in plan mode; go ahead.' }], structuredContent: { status: 'not_planning' } });
      expect(holds).toEqual([]);
    }
  });

  it('holds the call on a plan card, then switches the run to its mode once its person approves', async () => {
    const { service, run, holds, sentRules, events, queries } = setup({ status: 'planning', outcome: 'allowed' });
    const result = await service.propose(run, PLAN, signal);
    expect(holds).toHaveLength(1);
    expect(holds[0]!.tool).toBe('propose_plan');
    expect(holds[0]!.card).toEqual({
      title: 'Plan: Move the pricing FAQ into its own page.',
      details: 'Claude Code wants to carry out this plan. Nothing changes until you approve it.',
      card: { kind: 'plan', plan: { ...PLAN, details: null }, mode: 'auto' },
    });
    expect(queries.some((sql) => sql.startsWith(`UPDATE "runs" SET "plan_status" = 'approved'`))).toBe(true);
    // The runner hears the rules of the run's mode, for its agent's sandbox tools.
    expect(sentRules).toEqual([AFTER]);
    expect(events).toEqual([
      ['run.plan_approved', { mode: 'auto', by: { userId: ALEX, name: 'Alex Morgan' } }],
      ['plan.updated', { entries: PLAN.steps.map((content) => ({ content, status: 'pending' })) }],
    ]);
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Approved. Go ahead.\n\nThe plan:\n1. Read /Marketing/pricing.md\n2. Write /Marketing/pricing-faq.md' }],
      structuredContent: { status: 'approved', mode: 'auto', steps: PLAN.steps },
    });
  });

  it('switches once: a second approval that crossed the first sends nothing more', async () => {
    const { service, run, sentRules, events } = setup({ status: 'planning', outcome: 'allowed', updated: false });
    const result = await service.propose(run, PLAN, signal);
    expect(sentRules).toEqual([]);
    expect(events).toEqual([]);
    expect(result.structuredContent).toEqual({ status: 'approved', mode: 'auto', steps: PLAN.steps });
  });

  it("passes Change plan's feedback on, and the run stays planning", async () => {
    const { service, run, sentRules, events } = setup({ status: 'planning', outcome: 'changed' });
    const result = await service.propose(run, PLAN, signal);
    expect(result).toEqual({
      content: [
        {
          type: 'text',
          text: 'The person wants changes to the plan: Keep the FAQ on the same page.\n\nRevise the plan, then call propose_plan again. Changes stay blocked until a plan is approved.',
        },
      ],
      structuredContent: { status: 'changes_requested', feedback: 'Keep the FAQ on the same page.' },
    });
    expect(sentRules).toEqual([]);
    expect(events).toEqual([]);
  });

  it('says the run ends when its person canceled the plan', async () => {
    const { service, run, sentRules } = setup({ status: 'planning', outcome: 'canceled' });
    expect(await service.propose(run, PLAN, signal)).toEqual({
      content: [{ type: 'text', text: 'The person canceled the plan, so this run ends now. Stop here.' }],
      structuredContent: { status: 'canceled' },
    });
    expect(sentRules).toEqual([]);
  });

  it('keeps changes blocked when nobody answered in time', async () => {
    const { service, run, sentRules } = setup({ status: 'planning', outcome: 'expired' });
    const result = await service.propose(run, PLAN, signal);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        type: 'text',
        text: "Nobody answered your plan within 5 minutes, so changes stay blocked. Don't make changes: end your turn with your plan as your answer, so the person can read it and reply.",
      },
    ]);
    expect(sentRules).toEqual([]);
  });
});
