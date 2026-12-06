// Agents a run starts on its person's own plan (contracts/agent-swarms.md, "Plans";
// contracts/run-locations.md, "Agents a run starts on your plan"): where such a helper can go, the
// lead it needs, and the start card's warning. The words that reach people say "agents"; what goes
// back to the agent as a tool error says "helper", as its tools do. Framework-free.
import { isGoingStatus, type RunPlanHelper, type RunSandbox } from '../../runs/lib/run-types.js';

/** A person's own place a plan helper can run at: its lead's Mac or cloud machine. */
export interface PlanSpot {
  kind: 'mac' | 'machine';
  /** As a start names it: `mac:<runnerId>` or `machine`. */
  where: string;
  /** The Mac's runner id, or the machine's id. */
  id: string;
}

/**
 * A plan helper's place, as its row keeps it (`swarm_helpers.plan`) from the start its person
 * answered: where it runs, the place's name, the plan's words and who answered the card.
 */
export interface HelperPlan {
  where: string;
  name: string;
  /** "Your Claude plan", as the place says it; null when it says none. */
  planName: string | null;
  /** The person who answered the `start_helpers` card: the lead's person. */
  answeredBy: string;
}

/** Runs at once at a person's own place (contracts/agent-swarms.md, "Limits"): a Mac's 2, a machine's `MACHINE_RUNS` (2 unless the runner says otherwise). */
export const PLACE_RUNS_AT_ONCE = { mac: 2, machine: 2 } as const;

/** The lead's own Mac or cloud machine, the only places its plan helpers go; null for anywhere else. */
export function planSpotOf(lead: { sandbox: RunSandbox | null; runnerId: string | null }): PlanSpot | null {
  const sandbox = lead.sandbox;
  if (sandbox?.kind === 'mac') {
    const runnerId = sandbox.runnerId ?? lead.runnerId;
    return runnerId ? { kind: 'mac', where: `mac:${runnerId}`, id: runnerId } : null;
  }
  if (sandbox?.kind === 'machine' && sandbox.machineId) return { kind: 'machine', where: 'machine', id: sandbox.machineId };
  return null;
}

/** The lead run as the plan checks read it. */
export interface PlanLeadRun {
  startedBy: string;
  status: string;
  parentRunId: string | null;
  routineId: string | null;
  sandbox: RunSandbox | null;
  runnerId: string | null;
}

/**
 * Why a lead can't start plan helpers at `spot` (checks 3 and 4), in a helper's words; null when it
 * can: it acts for `personId`, who started it themselves (not a routine, nor an agent: a helper is
 * an agent's start), it is still going, and it runs at that very place. A run on a person's Mac or
 * machine was started by that person, signed in: those places refuse every other start.
 */
export function planLeadProblem(lead: PlanLeadRun, personId: string, spot: Pick<PlanSpot, 'kind' | 'id'>): string | null {
  if (lead.routineId) return "Routines never run on anyone's own plan.";
  if (lead.startedBy !== personId) return 'Only the person a run acts for can lend it their plan.';
  if (lead.parentRunId) return "This run was started by an agent, not by its person, so the helpers it starts can't use their plan. Start them with where: cloud.";
  if (!isGoingStatus(lead.status)) return 'This run has ended.';
  const at = planSpotOf(lead);
  if (!at || at.kind !== spot.kind || at.id.toLowerCase() !== spot.id.toLowerCase()) {
    return "A helper on a person's plan runs only where its lead runs.";
  }
  return null;
}

/**
 * Whether a start may go to a person's Mac or cloud machine as a plan helper (their check 2's one
 * exception): the start names its lead and is made with the lead's own token or for it, the person
 * answered its card themselves, and the lead passes `planLeadProblem` at that place now.
 */
export function planPassHolds(
  pass: RunPlanHelper | null | undefined,
  startedBy: { userId: string; run?: { id: string } | null },
  lead: PlanLeadRun | null,
  spot: Pick<PlanSpot, 'kind' | 'id'>,
): boolean {
  if (!pass || !lead) return false;
  if (pass.answeredBy !== startedBy.userId) return false;
  if (startedBy.run?.id !== pass.leadRunId) return false;
  return planLeadProblem(lead, startedBy.userId, spot) === null;
}

/** How many sessions draw on the plan at once: the lead and its plan helpers, up to the place's own limit. */
export function sessionsAtOnce(kind: PlanSpot['kind'], helpers: number): number {
  return Math.max(1, Math.min(helpers + 1, PLACE_RUNS_AT_ONCE[kind]));
}

/**
 * The start card's warning ("Plans"): "This runs 3 agents on your Claude plan, with this run: up to 2
 * sessions at once on one plan's 5-hour limit." Claude's plans have the 5-hour limit; others say
 * "on one plan's limits".
 */
export function planWarning(input: { helpers: number; planName: string | null; sessionsAtOnce: number; harness: string | null }): string {
  const agents = `${input.helpers} agent${input.helpers === 1 ? '' : 's'}`;
  const plan = (input.planName ?? 'your own plan').replace(/^Your /, 'your ');
  const limit = input.harness === 'claude-code' ? "one plan's 5-hour limit" : "one plan's limits";
  const sessions = `${input.sessionsAtOnce} session${input.sessionsAtOnce === 1 ? '' : 's'}`;
  return `This runs ${agents} on ${plan}, with this run: up to ${sessions} at once on ${limit}.`;
}
