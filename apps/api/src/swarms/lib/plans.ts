// Agents a run starts on its person's own plan (contracts/agent-swarms.md, "Plans";
// contracts/run-locations.md, "Agents a run starts on your plan"): where such a helper can go, the
// lead it needs, and what the start card's warning is worded from. What goes back to the agent as a
// tool error says "helper", as its tools do. Framework-free.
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

/**
 * The sessions drawing on one plan when its helpers start (the estimate's `plan.sessionsAtOnce`):
 * the lead's and each plan helper's. The place's own limit still holds: helpers over it wait there.
 */
export function sessionsOnPlan(helpers: number): number {
  return Math.max(0, helpers) + 1;
}

/** A place's plan words as clients put them after "your": "Your Claude plan" is "Claude plan". */
export function planWords(planName: string | null): string {
  const words = (planName ?? '').trim().replace(/^your\s+/i, '');
  return words || 'own plan';
}
