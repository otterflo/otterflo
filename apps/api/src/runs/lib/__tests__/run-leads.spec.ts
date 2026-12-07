import { describe, expect, it } from 'vitest';
import { leadAgentOf, leadRunIds, runLeads, withLead } from '../run-leads.js';

const HELPER = 'b2000000-0000-4000-8000-000000000001';
const OTHER = 'b2000000-0000-4000-8000-000000000002';
const PERSON = { userId: 'u1', name: 'Alex Morgan', agent: { id: 'opencode', name: 'OpenCode' } };

describe("a run's lead", () => {
  it('asks once, for run ids only', async () => {
    const asked: unknown[][] = [];
    const leads = await runLeads(async (_sql, params) => {
      asked.push(params);
      return [{ id: HELPER, lead_agent: { id: 'claude-code', name: 'Claude Code' } }];
    }, [HELPER, null, HELPER, 'not-a-run', undefined, OTHER]);
    expect(asked).toEqual([[[HELPER, OTHER]]]);
    expect([...leads]).toEqual([[HELPER, { agent: { id: 'claude-code', name: 'Claude Code' } }]]);
  });

  it("asks nothing when there's no run to ask about", async () => {
    let asked = false;
    const leads = await runLeads(async () => {
      asked = true;
      return [];
    }, [null, 'v1']);
    expect(asked).toBe(false);
    expect(leads.size).toBe(0);
    expect(leadRunIds([HELPER, HELPER, ''])).toEqual([HELPER]);
  });

  it("leaves out a stored lead that isn't an agent", () => {
    expect(leadAgentOf({ id: 'claude-code', name: 'Claude Code' })).toEqual({ id: 'claude-code', name: 'Claude Code' });
    expect(leadAgentOf({ id: 'claude-code', name: '' })).toEqual({ id: 'claude-code', name: 'claude-code' });
    expect(leadAgentOf({ name: 'Claude Code' })).toBeNull();
    expect(leadAgentOf('Claude Code')).toBeNull();
    expect(leadAgentOf(null)).toBeNull();
  });

  it('adds the run and its lead to an author: "OpenCode, started by Claude Code for Alex Morgan"', () => {
    const leads = new Map([[HELPER, { agent: { id: 'claude-code', name: 'Claude Code' } }]]);
    expect(withLead(PERSON, HELPER, leads)).toEqual({ ...PERSON, runId: HELPER, lead: { agent: { id: 'claude-code', name: 'Claude Code' } } });
    // A run nobody started, a person's change, and something that isn't a run.
    expect(withLead(PERSON, OTHER, leads)).toEqual({ ...PERSON, runId: OTHER, lead: null });
    expect(withLead(PERSON, null, leads)).toEqual({ ...PERSON, runId: null, lead: null });
    expect(withLead(PERSON, 'run-1', leads)).toEqual({ ...PERSON, runId: null, lead: null });
  });
});
