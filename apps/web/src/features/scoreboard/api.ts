/** The server admins' scoreboard (contracts/product-api.md, "Scoreboard (server admins)"). */
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type OnboardingStep = "signed_up" | "company" | "teams" | "people" | "tools" | "finished" | "first_answer";
export type FailureReason =
  | "runner_lost"
  | "not_picked_up"
  | "queue"
  | "context"
  | "runner_setup"
  | "machine"
  | "plan_limit"
  | "cloud_models"
  | "no_model"
  | "model"
  | "sandbox_hour"
  | "sandbox"
  | "install"
  | "agent"
  | "repo"
  | "files"
  | "other";
export type Cap = "run_spending_limit" | "run_time_limit" | "spend_budget" | "budget_reached" | "included_month" | "included_day" | "sandbox_time" | "routine_skips";

export interface Scoreboard {
  generatedAt: string;
  days: number;
  since: string;
  signups: { total: number; byDay: Array<{ day: string; count: number }> };
  onboarding: Array<{ step: OnboardingStep; people: number }>;
  firstAnswer: { people: number; answered: number; medianSeconds: number | null; p75Seconds: number | null; p90Seconds: number | null };
  weeklyActive: {
    weeks: string[];
    workspaces: Array<{ id: string; name: string; slug: string; createdAt: string; members: number; active: number[] }>;
    more: number;
  };
  failedRuns: { ended: number; failed: number; byReason: Array<{ reason: FailureReason; count: number }> };
  caps: Array<{ cap: Cap; count: number }>;
}

export const SCOREBOARD_WINDOWS = [7, 30, 90] as const;

export const scoreboardQuery = (days: number) =>
  queryOptions({
    queryKey: ["server", "scoreboard", days] as const,
    queryFn: () => api.request<Scoreboard>("GET", `/v1/server/scoreboard?days=${days}`),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
