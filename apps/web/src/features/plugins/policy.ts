/* The workspace's policy for plugins in words and choices: the lines its rows show, and what its menus send. */
import type { PolicyApp, PolicyMode, PolicyTools, Rule, ToolPolicy } from "./types";

/** The one policy every tool of a group shares; null when they differ or one has none. */
export function sharedPolicy(policies: ReadonlyArray<ToolPolicy | null | undefined>): ToolPolicy | null {
  const first = policies[0];
  if (!first) return null;
  return policies.every((policy) => policy?.kind === first.kind && policy.rule === first.rule) ? first : null;
}

/** A tool's choice in the panel: each account decides, at least a rule, or locked. */
export type ToolChoice = "teams" | "floor" | "lock";
/** A group's choice: one for every tool of it, or "Per tool" when they differ. */
export type GroupChoice = ToolChoice | "per_tool";

export const TOOL_CHOICES: ReadonlyArray<{ value: ToolChoice; label: string; hint: string }> = [
  { value: "teams", label: "Teams decide", hint: "Each account has its own rule" },
  { value: "floor", label: "At least", hint: "Accounts can be stricter, not looser" },
  { value: "lock", label: "Locked", hint: "The same for every account" },
];

export const choiceOf = (policy: ToolPolicy | null | undefined): ToolChoice => policy?.kind ?? "teams";

/** A group's choice and rule: the one its tools share, else Per tool. */
export function groupChoice(apis: readonly string[], tools: PolicyTools): { choice: GroupChoice; rule: Rule | null } {
  if (!apis.length) return { choice: "teams", rule: null };
  if (apis.every((api) => !tools[api])) return { choice: "teams", rule: null };
  const shared = sharedPolicy(apis.map((api) => tools[api]));
  return shared ? { choice: shared.kind, rule: shared.rule } : { choice: "per_tool", rule: null };
}

/** The rule a new lock or floor starts at: Ask first, or what the tool takes nearest to it. */
export function startRule(takes: readonly Rule[]): Rule {
  return takes.includes("ask") ? "ask" : (takes[takes.length - 1] ?? "off");
}

/** A saved policy as it counts: a tool that spends money never runs without asking, whatever was locked for it. */
export function countingPolicy(policy: ToolPolicy | null | undefined, takes: readonly Rule[]): ToolPolicy | null {
  if (!policy) return null;
  return takes.includes(policy.rule) ? policy : { ...policy, rule: startRule(takes) };
}

/**
 * What the panel sends for a choice on tools (`PUT …/apps/:key` `tools`): Teams decide clears them;
 * At least and Locked set each tool to the rule given, or one it takes.
 */
export function toolsPatch(items: ReadonlyArray<{ api: string; takes: readonly Rule[] }>, choice: ToolChoice, rule: Rule | null): Record<string, ToolPolicy | null> {
  const patch: Record<string, ToolPolicy | null> = {};
  for (const item of items) {
    if (choice === "teams") {
      patch[item.api] = null;
      continue;
    }
    const wanted = rule && item.takes.includes(rule) ? rule : startRule(item.takes);
    patch[item.api] = { kind: choice, rule: wanted };
  }
  return patch;
}

/** The group's line: "6 tools · each account decides", "5 tools · 2 set by the workspace". */
export function groupLine(total: number, set: number): string {
  const tools = `${total.toLocaleString("en-US")} ${total === 1 ? "tool" : "tools"}`;
  if (set === 0) return `${tools} · each account decides`;
  if (set === total) return `${tools} · set by the workspace`;
  return `${tools} · ${set} set by the workspace`;
}

/** How many of an app's tools the workspace decides: "2 rules set", with More detail "1 locked, 1 at least". Nothing when none. */
export function rulesSummary(app: Pick<PolicyApp, "locked" | "floors">, detailed = false): string | null {
  const total = app.locked + app.floors;
  if (!total) return null;
  if (!detailed) return `${total} ${total === 1 ? "rule" : "rules"} set`;
  return [app.locked ? `${app.locked} locked` : null, app.floors ? `${app.floors} at least` : null].filter(Boolean).join(", ");
}

/** An app's second line: its accounts and teams, or that they're paused. */
export function appLine(app: Pick<PolicyApp, "accounts" | "teams" | "allowed" | "kind">): string {
  const noun = app.kind === "custom" ? "connection" : "account";
  if (!app.accounts) return `No ${noun}s yet`;
  const count = `${app.accounts} ${noun}${app.accounts === 1 ? "" : "s"}`;
  if (!app.allowed) return `${count} paused · ${app.accounts === 1 ? "comes" : "come"} back if you allow it again`;
  return app.teams.length ? `${count} · ${app.teams.join(", ")}` : count;
}

/** The line under "Teams can use HubSpot". */
export function allowedLine(input: { mode: PolicyMode; allowed: boolean; accounts: number; app: string; workspace: string }): string {
  const lead = input.mode === "approved" ? `${input.workspace} allows only approved plugins.` : `${input.workspace} allows any plugin unless it’s turned off here.`;
  const n = input.accounts;
  if (input.allowed) {
    const pause = n === 1 ? "its account pauses" : n > 1 ? `its ${n} accounts pause` : null;
    return `${lead} Turned off, ${pause ? `${pause} and ` : ""}nobody can connect it.`;
  }
  const paused = n === 1 ? "Its account is paused" : n > 1 ? `Its ${n} accounts are paused` : null;
  return `${lead} ${paused ? `${paused} and nobody` : "Nobody"} can connect ${input.app} until it’s allowed.`;
}
