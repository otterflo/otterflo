/*
 * What a plugin can do, grouped (W142b; contracts/plugins.md, "A plugin's page"): Reads, Changes
 * and Triggers, one rule per group with its exceptions. An account's rules are its abilities';
 * GitHub's and a database's are the workspace's tool rules. Plain functions, tested on their own.
 */
import { workspaceRule } from "@/features/settings/agent-rules";
import type { ToolInfo, ToolRules, ToolRuleValue } from "@/features/settings/api";
import type { Account, Rule } from "./types";

export type GroupKind = "reads" | "changes" | "triggers";

/** One thing a group's rule covers: an ability of an account, or a tool. */
export interface GroupItem {
  /** The ability's id (`send`) or the tool's (`git_push`). */
  id: string;
  label: string;
  rule: Rule;
  /** Its rule with none set. */
  default: Rule;
  /** The rules it can take: `spend` never runs on its own. */
  takes: readonly Rule[];
  /** What it covers, in words: an ability's APIs ("Search Notion", "Read a page"). */
  covers: string[];
  /** An account ability's tools, each with its rule (its own, or the ability's). */
  apis?: Array<{ api: string; title: string; rule: Rule; own: boolean }>;
}

/** A rule picked: for an ability or a tool rule (`id`), or for one of an ability's tools (`api`). */
export interface RuleChange {
  id: string;
  rule: Rule;
  api?: string;
}

export interface AbilityGroup {
  kind: GroupKind;
  items: GroupItem[];
  /** The rule most of its items have (a tie goes to the stricter one); null for a group without rules. */
  rule: Rule | null;
  /** The items whose rule isn't the group's. */
  exceptions: GroupItem[];
}

const STRICT: Record<Rule, number> = { allowed: 0, needs_approval: 1, ask: 2, off: 3 };
/** Every rule, least strict first: the order menus list them in. */
export const RULES: readonly Rule[] = ["allowed", "needs_approval", "ask", "off"];
/** GitHub's and databases' tool rules: no Needs approval there (the run's mode already decides). */
const TOOL_RULES: readonly Rule[] = ["allowed", "ask", "off"];

/** The rule most items have; a tie goes to the stricter rule. Null without items. */
export function groupRule(items: readonly Pick<GroupItem, "rule">[]): Rule | null {
  if (!items.length) return null;
  const counts = new Map<Rule, number>();
  for (const item of items) counts.set(item.rule, (counts.get(item.rule) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || STRICT[b[0]] - STRICT[a[0]])[0]![0];
}

export function groupOf(kind: GroupKind, items: GroupItem[]): AbilityGroup {
  const rule = groupRule(items);
  return { kind, items, rule, exceptions: rule ? items.filter((item) => item.rule !== rule) : [] };
}

/**
 * Changing a group's rule (Q3, contracts/plugins.md, "A plugin's page"): every item that had the
 * group's rule and takes the new one gets it; exceptions keep theirs. An item that can't take the
 * new rule keeps its own and becomes an exception.
 */
export function groupRuleChanges(group: Pick<AbilityGroup, "items" | "rule">, to: Rule): Array<{ id: string; rule: Rule }> {
  if (!group.rule || group.rule === to) return [];
  return group.items.filter((item) => item.rule === group.rule && item.takes.includes(to)).map((item) => ({ id: item.id, rule: to }));
}

/** A section's rule when every item has the same one; null when they differ (the toggle then shows none). */
export function sectionRule(items: readonly Pick<GroupItem, "rule">[]): Rule | null {
  const first = items[0]?.rule ?? null;
  return first !== null && items.every((item) => item.rule === first) ? first : null;
}

/**
 * One click on a section's toggle: every item that takes the rule gets it, its tools with rules of
 * their own included (accountPatch puts them back to the ability's); one that can't keeps its own.
 */
export function sectionChanges(items: readonly Pick<GroupItem, "id" | "rule" | "takes" | "apis">[], to: Rule): RuleChange[] {
  return items
    .filter((item) => item.takes.includes(to) && (item.rule !== to || (item.apis ?? []).some((api) => api.own && api.rule !== to)))
    .map((item) => ({ id: item.id, rule: to }));
}

/** The rules the group's menu offers: what any of its items takes. */
export function groupTakes(group: Pick<AbilityGroup, "items">): Rule[] {
  return RULES.filter((rule) => group.items.some((item) => item.takes.includes(rule)));
}

/**
 * An account's abilities as Reads and Changes (W142b's first two columns), each ability listing
 * the APIs it covers, in the account's order.
 */
export function accountGroups(account: Pick<Account, "abilities" | "apis">): { reads: AbilityGroup; changes: AbilityGroup } {
  const items = account.abilities.map(
    (ability): GroupItem & { effect: "read" | "write" } => ({
      id: ability.id,
      label: ability.label,
      rule: ability.rule,
      default: ability.default,
      takes: ability.takes,
      covers: (account.apis ?? []).filter((api) => api.ability === ability.id).map((api) => api.title),
      apis: (account.apis ?? [])
        .filter((api) => api.ability === ability.id)
        .map((api) => ({ api: api.api, title: api.title, rule: api.rule ?? ability.rule, own: api.own ?? false })),
      effect: ability.effect,
    }),
  );
  const strip = ({ effect: _effect, ...item }: GroupItem & { effect: string }): GroupItem => item;
  return {
    reads: groupOf("reads", items.filter((item) => item.effect === "read").map(strip)),
    changes: groupOf("changes", items.filter((item) => item.effect === "write").map(strip)),
  };
}

/**
 * What `PATCH /v1/plugins/accounts/:id` takes for rule changes. An ability's rule back at its
 * default goes as null, and its tools with rules of their own follow it again (apiRules null). A
 * tool's rule goes as it is: the API drops one that is its ability's anyway.
 */
export function accountPatch(changes: readonly RuleChange[], account: Pick<Account, "abilities" | "apis">): { rules?: Record<string, Rule | null>; apiRules?: Record<string, Rule | null> } {
  const rules: Record<string, Rule | null> = {};
  const apiRules: Record<string, Rule | null> = {};
  for (const change of changes) {
    const ability = account.abilities.find((candidate) => candidate.id === change.id);
    if (!ability) continue;
    if (change.api) {
      apiRules[change.api] = change.rule;
      continue;
    }
    rules[change.id] = change.rule === ability.default ? null : change.rule;
    for (const api of account.apis ?? []) if (api.ability === ability.id && api.own) apiRules[api.api] = null;
  }
  return { ...(Object.keys(rules).length ? { rules } : {}), ...(Object.keys(apiRules).length ? { apiRules } : {}) };
}

// GitHub and databases: the workspace's tool rules -----------------------------------------------

/** GitHub's tools that only read, and those that change something (contracts/plugins.md, "A plugin's page"). */
export const GITHUB_READ_TOOLS = ["list_pull_requests", "get_pull_request", "get_checks", "list_review_threads"] as const;
/** With pull request review's four (contracts/pull-request-review.md, "Agent tools") after `comment_on_pull_request`. */
export const GITHUB_CHANGE_TOOLS = [
  "git_push",
  "git_force_push",
  "open_pull_request",
  "comment_on_pull_request",
  "reply_to_review_comment",
  "resolve_review_thread",
  "update_pull_request",
  "update_pull_request_branch",
  "watch_pull_request",
] as const;
/** A database's tools: all three only read, and their rules apply to every database. */
export const DATABASE_READ_TOOLS = ["list_sources", "describe_source", "query_source"] as const;

/** The tools named, as a group's items, with the workspace's rule for each (as runs get it). */
export function toolItems(names: readonly string[], rules: Pick<ToolRules, "tools" | "workspace"> | undefined): GroupItem[] {
  if (!rules) return [];
  return names.flatMap((name) => {
    const tool = rules.tools.find((candidate) => candidate.tool === name);
    if (!tool) return [];
    const { rule } = workspaceRule(tool, rules.workspace, rules.tools);
    return [{ id: tool.tool, label: tool.title, rule, default: defaultOf(tool), takes: tool.takes?.length ? tool.takes : TOOL_RULES, covers: [] }];
  });
}

/** A tool rule change from a menu that offers the tool rules only: Needs approval never comes back from one. */
export function toolRuleOf(rule: Rule): ToolRuleValue {
  return rule === "needs_approval" ? "ask" : rule;
}

function defaultOf(tool: ToolInfo): Rule {
  return tool.default ?? (tool.readOnly ? "allowed" : "ask");
}
