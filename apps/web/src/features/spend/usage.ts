/*
 * The arithmetic behind Usage (W42) and Budgets (W43), without React: where a budget stands, the
 * month's pace, the rows of the breakdowns and the teams against their budgets.
 */
import type { Budget, ModelPrice, ModelUsage, TeamUsage } from "./api";
import { currentMonth } from "./money";

/** `/settings/usage?month=2026-11`: a month in the API's form, or none (this month). */
export function validateUsageSearch(search: Record<string, unknown>): { month?: string } {
  const month = typeof search.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month) ? search.month : undefined;
  return { month };
}

/** Where a budget stands: under 80%, at 80% (owners and admins were told), or spent. */
export type BudgetLevel = "ok" | "warning" | "spent";

/** The month's limit: what was set, plus what was raised for this month only. */
export function monthLimit(budget: Pick<Budget, "limitCents" | "raisedCents">): number {
  return budget.limitCents + budget.raisedCents;
}

/**
 * A budget's level, as the API counts it (contracts/spend.md): spent once less than a cent is
 * left after what was spent and what runs hold; at 80% once spend reaches 80% of the limit.
 */
export function budgetLevel(spentCents: number, limitCents: number, heldCents = 0): BudgetLevel {
  if (limitCents <= 0) return "ok";
  if (limitCents - spentCents - heldCents < 1) return "spent";
  if (spentCents * 100 >= limitCents * 80) return "warning";
  return "ok";
}

/** How full a bar is, 0 to 1. */
export function fraction(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.min(1, value / max);
}

/** Spend over the limit, rounded down: "77%". */
export function percentOf(spentCents: number, limitCents: number): number {
  return limitCents > 0 ? Math.floor((Math.max(0, spentCents) * 100) / limitCents) : 0;
}

function monthBounds(month: string): { start: number; end: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return { start: Date.UTC(year, index, 1), end: Date.UTC(year, index + 1, 1) };
}

const DAY = 86_400_000;

/**
 * Where the month ends up if runs keep spending as they have: spend so far over the time gone,
 * times the whole month. Only for the month going now, and only after its first day, so a
 * morning's spend never reads as the month's. Null otherwise.
 */
export function paceFor(spentCents: number, month: string, now: Date = new Date()): number | null {
  if (month !== currentMonth(now)) return null;
  const bounds = monthBounds(month);
  if (!bounds) return null;
  const gone = now.getTime() - bounds.start;
  if (gone < DAY) return null;
  return Math.max(spentCents, (spentCents / gone) * (bounds.end - bounds.start));
}

/** Whole days until the month's budgets reset, counting today: null for another month. */
export function daysLeft(month: string, now: Date = new Date()): number | null {
  if (month !== currentMonth(now)) return null;
  const bounds = monthBounds(month);
  if (!bounds) return null;
  return Math.max(1, Math.ceil((bounds.end - now.getTime()) / DAY));
}

/** The month before or after `month`: `2026-11`, -1 → `2026-10`. */
export function shiftMonth(month: string, by: number): string {
  const bounds = monthBounds(month);
  if (!bounds) return month;
  const date = new Date(bounds.start);
  date.setUTCMonth(date.getUTCMonth() + by);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The first `take` groups, and the rest as one "N others" row (null when there are none). */
export function topWithOthers<T extends { costCents: number }>(
  groups: readonly T[],
  take = 4,
): { shown: T[]; others: { count: number; costCents: number } | null } {
  const shown = groups.slice(0, take);
  const rest = groups.slice(take);
  return {
    shown,
    others: rest.length ? { count: rest.length, costCents: rest.reduce((sum, group) => sum + group.costCents, 0) } : null,
  };
}

/** "18.4M", "2.1M", "940K", "312". */
export function compactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${trim(tokens / 1_000_000)}M`;
  if (tokens >= 1_000) return `${trim(tokens / 1_000)}K`;
  return String(Math.max(0, Math.round(tokens)));
}

function trim(value: number): string {
  return value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
}

export interface TeamRow {
  key: string;
  /** Null: runs that charge no team (chat runs). */
  team: { id: string; name: string } | null;
  /** What the month's runs cost, as Usage counts them (a member's: only their own). */
  costCents: number;
  budget: Budget | null;
  /** The month's limit, when the team has a budget. */
  limitCents: number | null;
  /** What the bar shows: the budget's spend (every run it charged), else the runs' cost. */
  spentCents: number;
  level: BudgetLevel;
  percent: number | null;
}

/**
 * Teams against their budgets (W42 "By team"): every team with runs this month, and every team
 * with a budget, most spent first; runs that charge no team last. A team's bar is its budget's
 * own spend, so a member sees the team's whole spend against its limit.
 */
export function teamRows(byTeam: readonly TeamUsage[], budgets: readonly Budget[]): TeamRow[] {
  const teamBudgets = new Map(budgets.filter((budget) => budget.scope === "team" && budget.team).map((budget) => [budget.team!.id, budget]));
  const rows = new Map<string, TeamRow>();
  const row = (team: TeamRow["team"], costCents: number): TeamRow => {
    const budget = team ? (teamBudgets.get(team.id) ?? null) : null;
    const limit = budget ? monthLimit(budget) : null;
    const spent = budget ? budget.spentCents : costCents;
    return {
      key: team?.id ?? "none",
      team,
      costCents,
      budget,
      limitCents: limit,
      spentCents: spent,
      level: budget && limit ? budgetLevel(budget.spentCents, limit, budget.heldCents) : "ok",
      percent: limit ? percentOf(spent, limit) : null,
    };
  };
  for (const group of byTeam) rows.set(group.team?.id ?? "none", row(group.team, group.costCents));
  for (const budget of teamBudgets.values()) {
    if (!rows.has(budget.team!.id)) rows.set(budget.team!.id, row(budget.team, 0));
  }
  return [...rows.values()].sort((a, b) => {
    if (!a.team !== !b.team) return a.team ? -1 : 1;
    return b.spentCents - a.spentCents || (a.team?.name ?? "").localeCompare(b.team?.name ?? "");
  });
}

/** Models this workspace has to price itself (OpenAI-compatible) that ran this month without a price. */
export function unpricedModels(byModel: readonly ModelUsage[], prices: readonly Pick<ModelPrice, "provider" | "model">[]): ModelUsage[] {
  return byModel.filter(
    (group) => group.model.provider === "openai-compatible" && !prices.some((price) => price.provider === group.model.provider && price.model === group.model.id),
  );
}

/** "for Alex": the first name of the person a run acted for. */
export function forPerson(name: string): string {
  return `for ${name.trim().split(/\s+/)[0] || name}`;
}

/** "12 dictations · 4 min", "1 dictation · 20 sec"; Usage's Dictation line (contracts/spend.md, "Dictation"). */
export function dictationDetail(dictation: { count: number; seconds: number }): string {
  const count = `${dictation.count.toLocaleString("en-US")} ${dictation.count === 1 ? "dictation" : "dictations"}`;
  const seconds = Math.max(0, Math.round(dictation.seconds));
  return `${count} · ${seconds < 60 ? `${seconds} sec` : `${Math.round(seconds / 60).toLocaleString("en-US")} min`}`;
}
