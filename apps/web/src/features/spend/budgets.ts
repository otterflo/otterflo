/*
 * The rules behind Budgets (W43), without React: what a typed limit means, the single-run caps
 * an owner can pick, the "Saved" line, and the rows of the model prices.
 */
import type { ModelProvider } from "@/features/settings/api";
import type { Budget, ModelPrice, ModelUsage } from "./api";
import { formatCents, parseDollars } from "./money";

/** The most a monthly budget may be: $1,000,000 (contracts/spend.md). */
export const MAX_BUDGET_CENTS = 100_000_000;

/** The most one run may have, an owner's cap included: $1,000. */
export const MAX_RUN_CAP_CENTS = 100_000;

/** A limit as its field shows it: "5,000", "12.50"; nothing for no budget. */
export function budgetInputText(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return formatCents(cents, { whole: true }).replace(/^\$/, "");
}

export type BudgetInput = { kind: "clear" } | { kind: "set"; cents: number } | { kind: "invalid"; message: string };

/**
 * What a budget field says: empty takes the budget away, an amount from $0.01 to $1,000,000
 * sets it, anything else is a problem to show under the field.
 */
export function parseBudgetInput(text: string): BudgetInput {
  if (!text.trim()) return { kind: "clear" };
  const cents = parseDollars(text);
  if (cents === null) return { kind: "invalid", message: "Type an amount in dollars, such as 1,200." };
  if (cents < 1) return { kind: "invalid", message: "A budget is at least $0.01. Clear the field to take the budget away." };
  if (cents > MAX_BUDGET_CENTS) return { kind: "invalid", message: "A budget is at most $1,000,000 a month." };
  return { kind: "set", cents };
}

export type CapRole = "member" | "admin" | "owner";
export type RunBudgetCaps = Record<CapRole, number>;

export const CAP_ROLES: readonly CapRole[] = ["member", "admin", "owner"];

/** The caps an owner picks from, in cents: $1 to $1,000. */
export const CAP_PRESETS: readonly number[] = [100, 200, 500, 1_000, 2_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000];

/** The caps the menu offers: the presets, with the one set now when it isn't one of them. */
export function capOptions(current: number): number[] {
  const options = new Set(CAP_PRESETS);
  if (current >= 1 && current <= MAX_RUN_CAP_CENTS) options.add(current);
  return [...options].sort((a, b) => a - b);
}

/** Each role's cap when nothing is set (contracts/spend.md, "Role caps for one run"). */
export function defaultCaps(defaultMaxCostCents: number): RunBudgetCaps {
  return { member: Math.min(defaultMaxCostCents, MAX_RUN_CAP_CENTS), admin: 5_000, owner: MAX_RUN_CAP_CENTS };
}

/** The gray line under a role: whether its cap is the default, or the same as another role's. */
export function capNote(role: CapRole, caps: RunBudgetCaps, defaultMaxCostCents: number): string | null {
  const defaults = defaultCaps(defaultMaxCostCents);
  if (role === "owner" && caps.owner === caps.admin) return "Same as Admins";
  if (role === "member" && caps.member === defaults.member) return "Workspace default";
  if (caps[role] === defaults[role]) return "Default";
  return null;
}

/**
 * The change an owner's pick makes to `runBudgetCaps`: the default for the role goes back to
 * null, so it follows the workspace's default run budget again.
 */
export function capChange(role: CapRole, cents: number, defaultMaxCostCents: number): Partial<Record<CapRole, number | null>> {
  return { [role]: cents === defaultCaps(defaultMaxCostCents)[role] ? null : cents };
}

const TIME = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** "Saved · Dana Brooks, 10:42" (today) or "Saved · Dana Brooks, Nov 3": the budget changed last. */
export function savedLabel(budgets: readonly Pick<Budget, "updatedAt" | "updatedBy">[], now: Date = new Date()): string | null {
  let latest: { at: Date; name: string | null } | null = null;
  for (const budget of budgets) {
    if (!budget.updatedAt) continue;
    const at = new Date(budget.updatedAt);
    if (Number.isNaN(at.getTime())) continue;
    if (!latest || at > latest.at) latest = { at, name: budget.updatedBy?.name ?? null };
  }
  if (!latest) return null;
  const when = latest.at.toDateString() === now.toDateString() ? TIME.format(latest.at) : DAY.format(latest.at);
  return latest.name ? `Saved · ${latest.name}, ${when}` : `Saved · ${when}`;
}

/** A price per million tokens as its field shows it: "0.20", "2.4", "0.000600". */
export function priceInputText(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return "";
  return usd.toFixed(Math.max(2, decimals(usd)));
}

function decimals(value: number): number {
  const text = String(value);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : Math.min(6, text.length - dot - 1);
}

/** A typed price: US dollars per million tokens, 0 to 1,000 with up to 6 decimals; null when it isn't one. */
export function parsePriceInput(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, "").trim();
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned) && !/^\d+\.$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 && value <= 1000 ? value : null;
}

export interface PriceRow {
  model: string;
  /** Where it is served: the provider's label, such as "Local models". */
  source: string;
  price: ModelPrice | null;
  /** Tokens it used in the month (input and output). */
  tokens: number;
  runs: number;
}

/**
 * The models a workspace prices itself (W43 "Prices for custom models"): every model of its
 * OpenAI-compatible providers, then prices left over from a provider that is gone. Unpriced
 * models that ran come first.
 */
export function priceRows(providers: readonly ModelProvider[], prices: readonly ModelPrice[], byModel: readonly ModelUsage[]): PriceRow[] {
  const used = new Map(
    byModel.filter((group) => group.model.provider === "openai-compatible").map((group) => [group.model.id, group] as const),
  );
  const priced = new Map(prices.filter((price) => price.provider === "openai-compatible").map((price) => [price.model, price] as const));
  const rows = new Map<string, PriceRow>();
  for (const provider of providers) {
    if (provider.provider !== "openai-compatible") continue;
    for (const model of provider.models) {
      if (rows.has(model)) continue;
      const group = used.get(model);
      rows.set(model, {
        model,
        source: provider.label || "OpenAI-compatible",
        price: priced.get(model) ?? null,
        tokens: group ? group.inputTokens + group.outputTokens : 0,
        runs: group?.runs ?? 0,
      });
    }
  }
  for (const [model, price] of priced) {
    if (rows.has(model)) continue;
    const group = used.get(model);
    rows.set(model, { model, source: "No provider serves it now", price, tokens: group ? group.inputTokens + group.outputTokens : 0, runs: group?.runs ?? 0 });
  }
  for (const [model, group] of used) {
    if (rows.has(model)) continue;
    rows.set(model, { model, source: "No provider serves it now", price: null, tokens: group.inputTokens + group.outputTokens, runs: group.runs });
  }
  const rank = (row: PriceRow) => (row.price ? 1 : row.tokens > 0 ? 0 : 1);
  return [...rows.values()].sort((a, b) => rank(a) - rank(b));
}

/** The people who may get a budget of their own: members without one, by name. */
export function peopleWithoutBudget<T extends { userId: string; name: string; email: string }>(members: readonly T[], budgets: readonly Budget[]): T[] {
  const taken = new Set(budgets.filter((budget) => budget.scope === "person" && budget.person).map((budget) => budget.person!.userId));
  return members.filter((member) => !taken.has(member.userId)).sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}
