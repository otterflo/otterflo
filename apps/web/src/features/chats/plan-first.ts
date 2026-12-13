import { ownPlan } from "@/features/run-locations/choices";

/*
 * "Plan first" (contracts/agent-runs.md, "Plan first"): the message's run researches without
 * changing anything, proposes a plan and waits for the person's approval (./plan-card.tsx). The
 * composer offers it as one of its modes (./mode.ts, ./mode-chip.tsx); starting a run again
 * plans first when the run did.
 */

/** Where plan first can't run: a person's own Mac, server or cloud machine (the API refuses it there). */
export const PLAN_FIRST_ELSEWHERE = "Plan first runs on Otterflo's runners and remote runners only, for now.";

/** Plan first on or off, and why it is off where the run goes. */
export interface PlanFirstChoice {
  on: boolean;
  /** Why plan first can't run where the message's run goes; null when it can. */
  blocked?: string | null;
}

/** Why a run sent to `where` can't plan first, or null. */
export function planFirstBlocked(where: string | null | undefined): string | null {
  return ownPlan(where) ? PLAN_FIRST_ELSEWHERE : null;
}

/** The message's `agent.planFirst`: `true` only while it is on and can run where the run goes; else left out. */
export function planFirstInput(choice: Pick<PlanFirstChoice, "on" | "blocked"> | null | undefined): { planFirst?: true } {
  return choice?.on && !choice.blocked ? { planFirst: true } : {};
}

/** The chats a list holds, with one added (the newest 200) or taken out. */
export function withPlanFirst(ids: readonly string[], chatId: string, on: boolean): string[] {
  return on ? [...new Set([...ids, chatId])].slice(-200) : ids.filter((id) => id !== chatId);
}
