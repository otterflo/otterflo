// Runners as places (contracts/run-locations.md, "When a place counts as away"): a runner row's
// kind, presence and agents, read defensively from what its heartbeats stored. Framework-free.
import { SERVER_HARNESSES } from '../../runners/lib/runner-heartbeat.js';
import { MAC_HARNESSES, ONLINE_SECONDS, servesOf } from '../../runners/lib/runner-types.js';
import { billingOf, type Place, type PlaceKind, type PlaceState } from './places.js';

/**
 * A runner's kind in SQL: `runners.kind`, or for a row from before it (null) a workspace runner
 * without a person and a Mac with one.
 */
export const runnerKindSql = (alias: string) =>
  `COALESCE(${alias}."kind", CASE WHEN ${alias}."personal_user_id" IS NULL THEN 'workspace' ELSE 'mac' END)`;

/** The agents a personal server runs: each the person's own CLI, signed in on it. */
export { SERVER_HARNESSES } from '../../runners/lib/runner-heartbeat.js';

/** What a heartbeat's `state` says (Macs): the app announced sleep or quitting, so it is away at once. */
export const AWAY_STATES = ['sleeping', 'quitting'] as const;

/** The work poll of a runner at its concurrency (`runs=0`) marks it busy for this long. */
export const BUSY_SECONDS = 35;
export const busyKey = (runnerId: string) => `otterflo:runner-busy:${runnerId}`;

/** A runner row, as the places read it. */
export interface RunnerPlaceRow {
  id: string;
  name: string;
  kind: 'workspace' | 'mac' | 'server';
  personal_user_id: string | null;
  members: boolean;
  last_seen_at: Date | null;
  serves: unknown;
}

export const RUNNER_PLACE_COLUMNS = (alias: string) =>
  `${alias}."id", ${alias}."name", ${runnerKindSql(alias)} AS "kind", ${alias}."personal_user_id", ${alias}."members", ${alias}."last_seen_at", ${alias}."serves"`;

/** The place kind a runner row is. */
export const placeKindOf = (row: Pick<RunnerPlaceRow, 'kind'>): PlaceKind => (row.kind === 'workspace' ? 'runner' : row.kind);

/** A runner's heartbeat `state` (`awake`, `sleeping`, `quitting`), or null. */
export function heartbeatState(serves: unknown): string | null {
  const state = serves && typeof serves === 'object' ? (serves as { state?: unknown }).state : null;
  return typeof state === 'string' ? state : null;
}

/** The runs a Mac reported changing files in a repo folder (`repoRuns`). */
export function repoRunsOf(serves: unknown): string[] {
  const value = serves && typeof serves === 'object' ? (serves as { repoRuns?: unknown }).repoRuns : null;
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map((id) => id.toLowerCase()) : [];
}

/** Whether a server's heartbeat lists a signed-in account for the harness (its CLI's own report: never a credential). */
export function signedIn(serves: unknown, harness: string): boolean {
  const accounts = serves && typeof serves === 'object' ? (serves as { accounts?: unknown }).accounts : null;
  if (!accounts || typeof accounts !== 'object') return false;
  const account = (accounts as Record<string, unknown>)[harness];
  if (!account || typeof account !== 'object') return false;
  const { email, method, plan } = account as Record<string, unknown>;
  return [email, method, plan].some((value) => typeof value === 'string' && value.trim() !== '');
}

/** Away or not, from its presence: offline (no heartbeat for 60 seconds), asleep (it said so), or here. */
export function presence(row: Pick<RunnerPlaceRow, 'last_seen_at' | 'serves' | 'kind'>, now = Date.now()): 'here' | 'asleep' | 'offline' {
  const state = row.kind === 'mac' ? heartbeatState(row.serves) : null;
  if (!row.last_seen_at || now - row.last_seen_at.getTime() > ONLINE_SECONDS * 1000) return state === 'sleeping' ? 'asleep' : 'offline';
  if (state === 'sleeping') return 'asleep';
  if (state === 'quitting') return 'offline';
  return 'here';
}

/** How long its place has been away, in seconds; 0 while it is here. */
export function awaySeconds(row: Pick<RunnerPlaceRow, 'last_seen_at' | 'serves' | 'kind'>, now = Date.now()): number {
  if (presence(row, now) === 'here') return 0;
  return row.last_seen_at ? Math.max(0, Math.floor((now - row.last_seen_at.getTime()) / 1000)) : Number.MAX_SAFE_INTEGER;
}

/** The harness ids a runner runs now, by its kind. */
export function agentsOf(row: Pick<RunnerPlaceRow, 'kind' | 'serves'>): string[] {
  const agents = servesOf(row.serves).agents.filter((agent): agent is string => typeof agent === 'string');
  if (row.kind === 'mac') return agents.filter((agent) => MAC_HARNESSES.includes(agent));
  if (row.kind === 'server') return agents.filter((agent) => SERVER_HARNESSES.includes(agent));
  return agents;
}

/**
 * A runner row as a place for one agent's run: its state now, and the sentence when it can't take
 * the run. `agent` is the run's agent (null for the picker without one); `busy` its work poll said
 * it is at its concurrency.
 */
export function runnerPlace(
  row: RunnerPlaceRow,
  agent: { name: string; harness: string; runnable: boolean } | null,
  options: { busy: boolean; off: string | null; now?: number },
): Place {
  const kind = placeKindOf(row);
  const agents = agentsOf(row);
  const base = { where: `${kind}:${row.id}`, kind, name: row.name, billing: billingOf(kind), agents };
  const state = (value: PlaceState, reason: string | null = null): Place => ({ ...base, state: value, reason });
  if (options.off) return state('off', options.off);
  if (agent && (!agents.includes(agent.harness) || !agent.runnable)) {
    return state('unavailable', kind === 'mac' ? `The Otterflo app on ${row.name} didn't find ${agent.name} and its ACP adapter.` : `${agent.name} can't run on ${row.name}.`);
  }
  if (!row.last_seen_at) return state('unavailable', `${row.name} hasn't connected yet.`);
  const here = presence(row, options.now);
  if (here === 'asleep') return state('asleep', `${row.name} is asleep.`);
  if (here === 'offline') return state('offline', `${row.name} is offline.`);
  if (agent && kind === 'server' && !signedIn(row.serves, agent.harness)) {
    const cli = agent.harness === 'codex' ? 'codex' : 'claude';
    return state('signed_out', `${agent.name} on ${row.name} isn't signed in. Run \`sudo otterflo-runner sign-in ${cli}\` there.`);
  }
  return state(options.busy ? 'busy' : 'ready');
}
