/*
 * An app's page with an account connected (P13; contracts/plugins.md, "Rules"): which account's
 * rules the page shows, and each listed tool's rule in it. A rule belongs to an ability, so the
 * tools of one ability share it: changing one changes them all.
 */
import type { Ability, Account, Plugin, Rule } from "../types";

/**
 * The accounts of a provider whose rules the viewer sees, connected or needing a reconnect: the
 * workspace's first, then the viewer's own, by name. Someone else's own account has no rules here.
 */
export function rulesAccounts(plugins: readonly Plugin[], provider: string, viewerId: string): Plugin[] {
  const rank = (plugin: Plugin) => (plugin.owner.kind === "workspace" ? 0 : plugin.owner.userId === viewerId ? 1 : 2);
  return plugins
    .filter((plugin) => plugin.kind === "account" && plugin.provider === provider && plugin.status !== "disconnected" && plugin.rules !== null)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export interface ToolRule {
  ability: Ability;
  rule: Rule;
  /** How many of the account's tools share the ability's rule. */
  shares: number;
}

/** A listed tool's rule in the account: its ability's. Null for a tool the account doesn't list. */
export function toolRule(account: Pick<Account, "abilities" | "apis">, api: string): ToolRule | null {
  const listed = (account.apis ?? []).find((candidate) => candidate.api === api);
  if (!listed) return null;
  const ability = account.abilities.find((candidate) => candidate.id === listed.ability);
  if (!ability) return null;
  return { ability, rule: ability.rule, shares: (account.apis ?? []).filter((candidate) => candidate.ability === ability.id).length };
}

/** The rule menu's heading: "Send email and replies · 3 tools share this rule". */
export function ruleHeading(rule: Pick<ToolRule, "ability" | "shares">): string {
  return rule.shares > 1 ? `${rule.ability.label} · ${rule.shares} tools share this rule` : rule.ability.label;
}

/** A section of the page (Reads: the APIs that never write; Changes: the rest) as the abilities its tools have in the account. */
export function sectionAbilities(account: Pick<Account, "abilities" | "apis">, section: "reads" | "changes"): Ability[] {
  const ids = new Set((account.apis ?? []).filter((api) => (api.writes === "never") === (section === "reads")).map((api) => api.ability));
  return account.abilities.filter((ability) => ids.has(ability.id));
}
