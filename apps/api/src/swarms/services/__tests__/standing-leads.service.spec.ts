import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import type { ChatLeads } from '../../../chats/services/chat-leads.js';
import { StandingLeadsService } from '../standing-leads.service.js';

/** A database that answers each of leadsOf's three reads by what it asks for. */
function service(rows: { agents?: unknown[]; plans?: unknown[]; cards?: unknown[] }) {
  const asked: string[] = [];
  const dataSource = {
    query: async (sql: string) => {
      asked.push(sql);
      if (sql.includes('"swarm_helpers"')) return rows.agents ?? [];
      if (sql.includes('"chat_plans"')) return rows.plans ?? [];
      if (sql.includes('"approvals"')) return rows.cards ?? [];
      return [];
    },
  } as unknown as DataSource;
  return new StandingLeadsService(dataSource, { set: () => undefined } as unknown as ChatLeads, null as never, null as never, null as never);
}

describe('a lead that stays in the chat list (contracts/agent-swarms.md, "A lead that stays")', () => {
  it('marks the chats whose runs started agents, or whose lead kept a plan, with their counts and cards', async () => {
    const leads = await service({
      agents: [
        { chat_id: 'c-1', total: 5, going: 2 },
        { chat_id: 'c-3', total: 0, going: 0 },
      ],
      plans: [{ chat_id: 'c-2', path: '/My files/plans/Spring launch.md' }],
      cards: [
        { chat_id: 'c-1', count: 1 },
        { chat_id: 'c-4', count: 3 },
      ],
    }).leadsOf({ userId: 'u-1' }, 'w-1', ['c-1', 'c-2', 'c-3', 'c-4']);
    expect(Object.fromEntries(leads)).toEqual({
      'c-1': { plan: null, going: 2, total: 5, needsYou: 1 },
      'c-2': { plan: '/My files/plans/Spring launch.md', going: 0, total: 0, needsYou: 0 },
    });
  });

  it('reads nothing for no chats', async () => {
    expect((await service({}).leadsOf({ userId: 'u-1' }, 'w-1', [])).size).toBe(0);
  });
});
