// Whether a change of a tool's rule lets agents do more (contracts/product-api.md, "What an API key
// can't do"). Framework-free.
import { looserRule } from '../../auth/lib/looser.js';
import type { ToolRuleValue } from '../entities/tool-rule.entity.js';
import { mergeRules } from './merge-rules.js';
import { TOOL_CATALOG } from './tool-catalog.js';

type Rules = Record<string, ToolRuleValue>;
type Rule = ToolRuleValue | null;

/** A rule as it is stored: the workspace's (no `userId`) or a person's own. */
export interface StoredRule {
  userId: string | null;
  tool: string;
  rule: ToolRuleValue;
}

/** One rule set, or with null taken away. */
export interface RuleChange extends Omit<StoredRule, 'rule'> {
  rule: Rule;
}

/** The rules that count for one person: the workspace's and their own. */
export interface PersonRules {
  workspace: Rules;
  personal: Rules;
}

const followed = (tool: string): string | undefined => TOOL_CATALOG.find((entry) => entry.tool === tool)?.follows;

/** The tools whose rules say what a tool gets: its own, the one it follows, and `*`. */
export const rulesBehind = (tool: string): string[] => [tool, '*', followed(tool)].filter((one) => one !== undefined);

/**
 * From the strictest: Off, Ask, no rule, Allowed. With no rule a tool runs in Auto if its changes
 * can be undone, and asks in the stricter modes, so Allowed is more even for a tool that runs anyway.
 */
export const looserToolRule = (before: Rule, after: Rule): boolean => looserRule(before ?? 'needs_approval', after ?? 'needs_approval');

/** A tool's rules for one person: the workspace's, their own, and what holds, as the API looks it up and as a runner does, which knows what the tool follows. */
function rulesOf(tool: string, { workspace, personal }: PersonRules): Rule[] {
  const merged = mergeRules(workspace, personal);
  const follows = followed(tool);
  const byFollowing = follows ? merged[follows] : undefined;
  return [workspace[tool], personal[tool], merged[tool] ?? merged['*'], merged[tool] ?? byFollowing ?? merged['*']].map((rule) => rule ?? null);
}

/**
 * Whether one tool's (or `*`'s) changed rule lets one person's agents do more. By what holds, so an
 * Ask doesn't open a tool that `*` keeps Off. And by the rule itself, whatever holds beside it: an
 * Ask or an Off isn't lost, nor an Allowed left behind, for the day another rule goes.
 */
export function looserForPerson(tool: string, before: PersonRules, after: PersonRules): boolean {
  const had = rulesOf(tool, before);
  return rulesOf(tool, after).some((rule, at) => looserToolRule(had[at]!, rule));
}

/** Whether a change lets anyone's agents do more. `stored`: the rules behind its tool, everyone's for a workspace rule. */
export function looserToolRules(stored: readonly StoredRule[], change: RuleChange): boolean {
  const { userId, tool, rule } = change;
  const changed = [...stored.filter((one) => one.tool !== tool || one.userId !== userId), ...(rule ? [{ userId, tool, rule }] : [])];
  const forPerson = (rules: readonly StoredRule[], person: string | null): PersonRules => {
    const of = (owner: string | null) => Object.fromEntries(rules.filter((one) => one.userId === owner).map((one) => [one.tool, one.rule]));
    return { workspace: of(null), personal: person ? of(person) : {} };
  };
  // Someone with no rule of their own is one of them (null) for a workspace rule.
  const people = new Set([userId, ...stored.map((one) => one.userId).filter((person) => !userId || person === userId)]);
  return [...people].some((person) => looserForPerson(tool, forPerson(stored, person), forPerson(changed, person)));
}
