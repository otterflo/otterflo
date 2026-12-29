import type { QueryClient } from "@tanstack/react-query";
import { lastWorkspace } from "@/features/workspaces/last-workspace";
import type { Me } from "@/lib/api/types";
import { onboardingResume } from "./api";

const WEEK = 7 * 24 * 60 * 60 * 1000;

/**
 * Whether the start page goes on with the setup of a new company that somebody left in the middle: for
 * a week, and until this browser has opened a workspace of theirs. From then on they work there, and
 * nobody is sent back to it.
 */
export async function goesOnWithSetup(queryClient: QueryClient, me: Pick<Me, "workspaces">, now = Date.now()): Promise<boolean> {
  if (me.workspaces.length === 0 || lastWorkspace(me)) return false;
  // Without an answer the workspace opens, as it would without a setup.
  const setup = (await onboardingResume(queryClient).catch(() => null))?.onboarding;
  return !!setup && setup.step !== "finished" && now - Date.parse(setup.createdAt) < WEEK;
}
