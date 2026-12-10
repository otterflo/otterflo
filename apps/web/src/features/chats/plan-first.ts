import { useCallback, useEffect, useMemo, useState } from "react";
import { isStringArray, readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { ownPlan } from "@/features/run-locations/choices";

/*
 * "Plan first" in the chat composer (./plan-first-toggle.tsx; contracts/agent-runs.md, "Plan
 * first"): the message's run researches without changing anything, proposes a plan and waits for
 * the person's approval (./plan-card.tsx). Kept per chat on this device, as "Use Private files"
 * is; a new chat keeps the choice once it is made.
 */

export const PLAN_FIRST_HINT = "The agent plans first and waits for your approval before it changes anything.";

/** Where plan first can't run: a person's own Mac, server or cloud machine (the API refuses it there). */
export const PLAN_FIRST_ELSEWHERE = "Plan first runs on Otterflo's runners and remote runners only, for now.";

/** The composer's toggle: on or off for this chat, and why it is off where the run goes. */
export interface PlanFirstChoice {
  on: boolean;
  onChange: (on: boolean) => void;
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

/** The chats with plan first on, on this device: the newest 200. */
export function withPlanFirst(ids: readonly string[], chatId: string, on: boolean): string[] {
  return on ? [...new Set([...ids, chatId])].slice(-200) : ids.filter((id) => id !== chatId);
}

/**
 * The toggle's state for the chat in view: stored per chat, or held here for a new chat until its
 * first message makes it (`keep` then stores it for the new chat).
 */
export function usePlanFirst(workspaceId: string, chatId: string | null): { on: boolean; onChange: (on: boolean) => void; keep: (chatId: string) => void } {
  const key = personKey(`otterflo.chats.planFirst.${workspaceId}`);
  const [ids, setIds] = useState<string[]>(() => readStored(key, [], isStringArray));
  useEffect(() => setIds(readStored(key, [], isStringArray)), [key]);
  const [fresh, setFresh] = useState(false);
  useEffect(() => setFresh(false), [chatId]);
  const set = useCallback(
    (id: string, on: boolean) =>
      setIds((previous) => {
        const next = withPlanFirst(previous, id, on);
        writeStored(key, next.length ? next : undefined);
        return next;
      }),
    [key],
  );
  return useMemo(
    () => ({
      on: chatId ? ids.includes(chatId) : fresh,
      onChange: (on: boolean) => (chatId ? set(chatId, on) : setFresh(on)),
      keep: (id: string) => set(id, true),
    }),
    [chatId, ids, fresh, set],
  );
}
