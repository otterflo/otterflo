// Which runs another run started, and that run's agent (contracts/agent-swarms.md, "What people
// see", Activity): screens say "OpenCode, started by Claude Code for Alex Morgan". Worked out when
// read, from the runs and their swarms: nothing is recorded on versions or comments for it, only the
// run that made each change. Framework-free: the caller passes its own query.
import { isUuid } from '../../common/lib/ids.js';

/** A helper run's lead, as an author shows it: the lead's agent. */
export interface RunLead {
  agent: { id: string; name: string };
}

/** An author with the run behind the change and that run's lead (contracts/tasks-api.md, "Shapes"). */
export type WithLead<T> = T & { runId: string | null; lead: RunLead | null };

export type LeadQuery = (sql: string, params: unknown[]) => Promise<Array<Record<string, unknown>>>;

/** A swarm's `lead_agent` as stored, or null when it isn't `{ id, name }`. */
export function leadAgentOf(value: unknown): RunLead['agent'] | null {
  if (!value || typeof value !== 'object') return null;
  const { id, name } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !id || typeof name !== 'string') return null;
  return { id, name: name || id };
}

/** The run ids worth asking about: UUIDs, each once. */
export function leadRunIds(runIds: Iterable<string | null | undefined>): string[] {
  return [...new Set([...runIds].filter((id): id is string => typeof id === 'string' && isUuid(id)))];
}

/**
 * The lead of each of these runs that another run, or a local agent, started (a helper: its
 * `swarm_id` names the swarm it belongs to), by run id, in one query. Runs nobody started, and
 * ids that aren't runs, are left out.
 */
export async function runLeads(query: LeadQuery, runIds: Iterable<string | null | undefined>): Promise<Map<string, RunLead>> {
  const ids = leadRunIds(runIds);
  if (!ids.length) return new Map();
  const rows = await query(`SELECT r."id", s."lead_agent" FROM "runs" r JOIN "swarms" s ON s."id" = r."swarm_id" WHERE r."id" = ANY($1::uuid[])`, [ids]);
  const leads = new Map<string, RunLead>();
  for (const row of rows) {
    const agent = leadAgentOf(row.lead_agent);
    if (typeof row.id === 'string' && agent) leads.set(row.id, { agent });
  }
  return leads;
}

/** An author with `runId` (null when there is none, or it isn't a run's id) and its run's `lead`. */
export function withLead<T extends object>(author: T, runId: string | null | undefined, leads: ReadonlyMap<string, RunLead>): WithLead<T> {
  const id = typeof runId === 'string' && isUuid(runId) ? runId : null;
  const lead = id ? leads.get(id) : undefined;
  return { ...author, runId: id, lead: lead ? { agent: { ...lead.agent } } : null };
}
