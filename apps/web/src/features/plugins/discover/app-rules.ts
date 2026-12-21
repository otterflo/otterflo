/*
 * An app's page with an account connected (P13; contracts/plugins.md, "Rules"): which account's
 * rules the page shows, and each listed tool's rule in it: its own when someone set one, else its
 * ability's.
 */
import type { Ability, Account, Plugin, Rule, ToolPolicy } from "../types";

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
  /** Its own rule when someone set one, else its ability's. */
  rule: Rule;
  own: boolean;
  /** The workspace's lock or floor on it (P18). */
  policy: ToolPolicy | null;
}

/** A listed tool's rule in the account. Null for a tool the account doesn't list. */
export function toolRule(account: Pick<Account, "abilities" | "apis">, api: string): ToolRule | null {
  const listed = (account.apis ?? []).find((candidate) => candidate.api === api);
  if (!listed) return null;
  const ability = account.abilities.find((candidate) => candidate.id === listed.ability);
  if (!ability) return null;
  return { ability, rule: listed.rule ?? ability.rule, own: listed.own ?? false, policy: listed.policy ?? null };
}

/**
 * A section of the page (Reads: the APIs that never write; Changes: the rest): the abilities its
 * tools have in the account, each with those tools, and every tool's rule, for the section's toggle.
 */
export function sectionOf(account: Pick<Account, "abilities" | "apis">, section: "reads" | "changes") {
  const apis = (account.apis ?? []).filter((api) => (api.writes === "never") === (section === "reads"));
  const items = account.abilities
    .filter((ability) => apis.some((api) => api.ability === ability.id))
    .map((ability) => ({
      id: ability.id,
      rule: ability.rule,
      takes: ability.takes,
      apis: apis.filter((api) => api.ability === ability.id).map((api) => ({ api: api.api, title: api.title, rule: api.rule ?? ability.rule, own: api.own ?? false })),
    }));
  // The section's toggle is held as its tools are, when they all share one policy.
  const first = apis[0]?.policy ?? null;
  const policy = first && apis.every((api) => api.policy?.kind === first.kind && api.policy.rule === first.rule) ? first : null;
  return { items, rules: items.flatMap((item) => item.apis.map((api) => ({ rule: api.rule }))), policy };
}
