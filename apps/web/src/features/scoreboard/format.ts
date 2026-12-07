/** Words for the scoreboard's codes, and its numbers as people read them. */
import type { Cap, FailureReason, OnboardingStep } from "./api";

export const STEP_LABELS: Record<OnboardingStep, string> = {
  signed_up: "Signed up",
  company: "Confirmed their company",
  teams: "Teams",
  people: "People",
  tools: "Tools",
  finished: "Finished onboarding",
  first_answer: "Got the first answer",
};

export const REASON_LABELS: Record<FailureReason, string> = {
  runner_lost: "Runner stopped or went away",
  not_picked_up: "No runner picked it up",
  queue: "Couldn't be queued",
  context: "Runner couldn't read the run",
  runner_setup: "Runner not set up for it",
  machine: "Cloud machine gone or signed out",
  plan_limit: "Person's Claude plan ran out",
  cloud_models: "Otterflo Cloud's models",
  no_model: "No model or key",
  model: "Model provider refused or failed",
  sandbox_hour: "Sandbox reached its hour",
  sandbox: "Sandbox didn't start or stopped",
  install: "Agent couldn't be installed",
  agent: "Agent stopped or crashed",
  repo: "Repo couldn't be checked out",
  files: "Files couldn't be copied or saved",
  other: "Something else",
};

export const CAP_LABELS: Record<Cap, string> = {
  run_spending_limit: "Runs stopped at their spending limit",
  run_time_limit: "Runs stopped at their time limit",
  spend_budget: "Runs stopped by a spending budget",
  budget_reached: "Budgets that reached 100%",
  included_month: "Workspaces out of included AI for the month",
  included_day: "Days the included AI cap was reached",
  sandbox_time: "Workspaces out of sandbox time now",
  routine_skips: "Routine firings skipped at a limit",
};

/** "42s", "3m", "1h 5m", "2d 4h"; an em dash for none. */
export function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

/** "62%", of a whole; none of none is an em dash. */
export function share(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";
}

/** "Dec 6", in UTC: the scoreboard's days are UTC days. */
export function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
