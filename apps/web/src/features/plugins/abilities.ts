/*
 * What agents may do with a plugin, and what is sent when someone changes it (contracts/plugins.md,
 * "Rules"). An account has a rule for each kind of action, and one tool can have its own. GitHub's and
 * a database's are the workspace's tool rules. Plain functions, tested on their own.
 */
import { effectiveRule } from "@otterflo/ui/lib/rule-words";
import { workspaceRule } from "@/features/settings/agent-rules";
import type { ToolInfo, ToolRules, ToolRuleValue } from "@/features/settings/api";
import { sharedPolicy } from "./policy";
import type { Ability, Account, AccountPatch, Rule, ToolPolicy } from "./types";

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
/** Whether a change lets agents do more. */
export const isLooser = (from: Rule, to: Rule): boolean => STRICT[to] < STRICT[from];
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

// An account ------------------------------------------------------------------------------------

/**
 * Drafts and organizing run in Auto and ask in the modes where changes ask, for as long as nobody set a
 * rule for them. The server's answer says `allowed` for that, as it does for a rule someone did set.
 */
const AUTO_WHEN_UNSET: ReadonlySet<string> = new Set(["draft", "organize"]);

/** The rule an ability has while nobody set one. */
const unsetRule = (ability: Pick<Ability, "id" | "default">): Rule => (AUTO_WHEN_UNSET.has(ability.id) && ability.default === "allowed" ? "needs_approval" : ability.default);

/** An ability's rule as a call meets it, before the workspace's policy. */
export function abilityRule(ability: Pick<Ability, "id" | "rule" | "default" | "own">): Rule {
  return !ability.own && ability.rule === ability.default ? unsetRule(ability) : ability.rule;
}

/** One tool of an account. */
export interface ToolCan {
  api: string;
  title: string;
  /** The kind of action it is, whose rule it follows until it has its own. */
  ability: string;
  rule: Rule;
  /** Someone set a rule for this tool alone. */
  own: boolean;
  takes: readonly Rule[];
  held: ToolPolicy | null;
  /** It can also only read, and goes by the rule for reading then. */
  sometimes: boolean;
}

/** One kind of action of an account: a row under "What agents can do". */
export interface KindCan {
  id: string;
  label: string;
  effect: Ability["effect"];
  /** Its rule. When all its tools have the same other one, that one: it is what happens. */
  rule: Rule;
  takes: readonly Rule[];
  held: ToolPolicy | null;
  /** How many of its tools end up with another rule than the row says. */
  differ: number;
  tools: ToolCan[];
}

const counts = ({ rule, held }: Pick<ToolCan, "rule" | "held">): Rule => effectiveRule(rule, held);

/** What agents can do with an account, a kind of action each, in the server's order. */
export function kindsOf(account: Pick<Account, "abilities" | "apis">): KindCan[] {
  return account.abilities.map((ability) => {
    const rule = abilityRule(ability);
    const tools = (account.apis ?? [])
      .filter((api) => api.ability === ability.id)
      .map((api): ToolCan => ({ api: api.api, title: api.title, ability: ability.id, rule: api.own ? (api.rule ?? rule) : rule, own: api.own ?? false, takes: ability.takes, held: api.policy ?? null, sometimes: api.writes === "sometimes" }));
    const held = ability.policy ?? sharedPolicy(tools.map((tool) => tool.held));
    const same = tools[0]?.rule;
    const shown = same !== undefined && tools.every((tool) => tool.rule === same) ? same : rule;
    return {
      id: ability.id,
      label: ability.label,
      effect: ability.effect,
      rule: shown,
      takes: ability.takes,
      held,
      differ: tools.filter((tool) => counts(tool) !== effectiveRule(shown, held)).length,
      tools,
    };
  });
}

/** Every tool of an account that only reads, and every other, with the lock or the floor they all share. */
export function toolsByEffect(account: Pick<Account, "abilities" | "apis">): { title: "Reads" | "Changes"; tools: ToolCan[]; held: ToolPolicy | null }[] {
  const reads = new Set((account.apis ?? []).filter((api) => api.writes === "never").map((api) => api.api));
  const all = kindsOf(account).flatMap((kind) => kind.tools);
  return [
    { title: "Reads" as const, tools: all.filter((tool) => reads.has(tool.api)) },
    { title: "Changes" as const, tools: all.filter((tool) => !reads.has(tool.api)) },
  ]
    .filter((part) => part.tools.length > 0)
    .map((part) => ({ ...part, held: sharedPolicy(part.tools.map((tool) => tool.held)) }));
}

/**
 * "Set all" over some tools: every kind of action among them that takes the rule gets it, and its tools
 * follow it again. One that can't have it, such as spending money, keeps its own.
 */
export function setAll(account: Pick<Account, "abilities" | "apis">, tools: readonly ToolCan[], to: Rule): RuleChange[] {
  const kinds = new Set(tools.map((tool) => tool.ability));
  return kindsOf(account)
    .filter((kind) => kinds.has(kind.id) && kind.takes.includes(to) && kind.tools.some((tool) => tool.own || tool.rule !== to))
    .map((kind) => ({ id: kind.id, rule: to }));
}

/**
 * What `PATCH /v1/plugins/accounts/:id` takes for rule changes. An ability's rule back at what it is with
 * none set goes as null, and its tools with rules of their own follow it again. A tool's rule goes as it
 * is: the API drops one that is its ability's anyway.
 */
export function accountPatch(changes: readonly RuleChange[], account: Pick<Account, "abilities" | "apis">): { rules?: Record<string, Rule | null>; apiRules?: Record<string, Rule | null> } {
  const rules: Record<string, Rule | null> = {};
  const apiRules: Record<string, Rule | null> = {};
  for (const change of changes) {
    const ability = account.abilities.find((candidate) => candidate.id === change.id);
    if (!ability) continue;
    if (change.api) {
      const picked = rules[ability.id];
      const auto = unsetRule(ability) === "needs_approval" && (picked === undefined ? !ability.own && ability.rule === ability.default : picked === null);
      apiRules[change.api] = auto && change.rule === "needs_approval" ? null : change.rule;
      // The API reads an ability nobody set as `allowed`, so it would drop "Always allow" for one of its tools.
      // With the ability's rule said, which changes nothing, the tool keeps its own.
      if (auto && change.rule === "allowed") rules[ability.id] ??= "needs_approval";
      continue;
    }
    rules[change.id] = change.rule === unsetRule(ability) ? null : change.rule;
    for (const api of account.apis ?? []) if (api.ability === ability.id && api.own) apiRules[api.api] = null;
  }
  return { ...(Object.keys(rules).length ? { rules } : {}), ...(Object.keys(apiRules).length ? { apiRules } : {}) };
}

/** The account as it is once a change of its rules is saved, for the page to show until the API has answered. */
export function withRules<Of extends Pick<Account, "abilities" | "apis">>(account: Of, { rules = {}, apiRules = {} }: Pick<AccountPatch, "rules" | "apiRules">): Of {
  const abilities = account.abilities.map((ability) => {
    const rule = rules[ability.id];
    return rule === undefined ? ability : { ...ability, rule: rule ?? ability.default, own: rule !== null };
  });
  const apis = account.apis?.map((api) => {
    const follows = abilities.find((ability) => ability.id === api.ability)?.rule ?? api.rule;
    const rule = api.api in apiRules ? apiRules[api.api] : api.own ? api.rule : null;
    // The API drops a tool's rule that is its ability's anyway.
    const own = Boolean(rule) && rule !== follows;
    return { ...api, rule: own ? rule! : follows, own };
  });
  return { ...account, abilities, ...(apis ? { apis } : {}) };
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
