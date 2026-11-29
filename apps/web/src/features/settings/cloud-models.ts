/**
 * What the Otterflo Cloud models row says (W133; contracts/cloud-services.md, "Models"): the
 * allowance as a percent of this month's, the month it counts, its state, and each model's dot.
 */
import type { CloudModels, ModelProvider } from "./api";

/** The read-only row of Otterflo Cloud's models, while the workspace has no provider of its own. */
export function cloudModelsRow(providers: readonly ModelProvider[] | undefined): (ModelProvider & { cloud: CloudModels }) | null {
  const row = providers?.find((provider) => provider.cloud);
  return row?.cloud ? (row as ModelProvider & { cloud: CloudModels }) : null;
}

/** The workspace's own providers: every row but the read-only ones. */
export function ownProviders(providers: readonly ModelProvider[] | undefined): ModelProvider[] {
  return (providers ?? []).filter((provider) => !provider.included);
}

/** This month's use as a whole percent of the allowance, at most 100; null with no allowance to count against. */
export function allowancePercent(allowance: CloudModels["allowance"]): number | null {
  if (!allowance || allowance.limit === null || allowance.limit <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((allowance.used / allowance.limit) * 100)));
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "November": the calendar month (UTC) the allowance counts. */
export function allowanceMonth(now = new Date()): string {
  return MONTH.format(now);
}

/** "Dec 1": when the allowance starts again, the first of next month (UTC). */
export function allowanceResets(now = new Date()): string {
  return DAY.format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
}

/**
 * The row's gray line, or its state in its place (W131's "one service's state"): used up until
 * the month turns, or out of reach.
 */
export function cloudRowLine(cloud: CloudModels, workspaceName: string, now = new Date()): { text: string; tone: "muted" | "warning" } {
  if (cloud.state === "plan_limit") return { text: `Allowance used up until ${allowanceResets(now)}`, tone: "warning" };
  if (cloud.state === "unavailable") return { text: "Unavailable right now · runs can’t start on it", tone: "warning" };
  return { text: `Included in this server’s plan · used until ${workspaceName} adds a provider of its own`, tone: "muted" };
}

/** A model's provider as W133's small dot: Anthropic's clay, OpenAI's ink. */
export function modelDotClass(provider: string): string {
  return provider === "anthropic" ? "bg-[#D97757]" : provider === "openai" ? "bg-foreground" : "bg-border-focus";
}
