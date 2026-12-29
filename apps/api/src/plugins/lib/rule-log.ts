// What changed in what agents may do with a plugin (contracts/plugins.md, "What changed"): a line for
// each rule, an ability's or one tool's, with what it was and what it is, who changed it and when.
// Whoever changes rules writes the lines in the transaction that changes them, while it holds the
// account or the custom plugin: so no change goes without its line, and the lines have the changes'
// order. Framework-free.
import { isDeepStrictEqual } from 'node:util';
import type { EntityManager } from 'typeorm';
import { seenLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';
import { applyPolicy, policyOf, type PolicyTools, sharedPolicy } from '../../plugin-policy/lib/policy.js';
import { ABILITY_IDS, type AbilityId, abilityLabel, abilityOf, type AccountRules, hasApiRule, type PluginRule, shownApiRule, shownRule } from './abilities.js';

type Database = Pick<EntityManager, 'query'>;

export interface RuleChange {
  /** The ability whose rule it is; null when it is one tool's. */
  ability: AbilityId | null;
  /** The tool whose rule it is: an API's id, or the name of a custom plugin's tool. Null when it is an ability's. */
  api: string | null;
  /** The words people saw: "Post and reply", or the tool's title. */
  label: string;
  from: PluginRule;
  to: PluginRule;
}

/** A rule at one moment: the plugin's own, and what the workspace's policy makes of it. */
export interface RuleThen {
  own: PluginRule;
  held: PluginRule;
}

/**
 * What a rule was and is, or null when it's the same: what agents may do, so the policy counts. A
 * rule of the plugin's own that changed while the policy held it where it is counts too.
 */
export function ruleMoved(before: RuleThen, after: RuleThen): { from: PluginRule; to: PluginRule } | null {
  const [from, to] = before.held === after.held ? [before.own, after.own] : [before.held, after.held];
  return from === to ? null : { from, to };
}

/** One of an app's tools, with the ability a call of it is. */
export interface LoggedTool {
  api: string;
  title: string;
  ability: AbilityId;
}

/** An app's tools, as lines name them. */
export const loggedTools = (apis: ReadonlyArray<Parameters<typeof abilityOf>[0] & { api: string; title: string }>): LoggedTool[] =>
  apis.map((api) => ({ api: api.api, title: api.title, ability: abilityOf(api) }));

/** An account's rules at one moment, with the workspace's policy on the app's tools. */
export type AccountRulesThen = AccountRules & { policy?: PolicyTools };

/**
 * What changed for an account's agents, abilities first. A tool that follows its ability is in its
 * ability's line; one that had or gets a rule of its own has a line, as one the workspace's policy
 * alone changed does. Without the app's tools (they can't be read now), the abilities only.
 */
export function accountRuleChanges(provider: string, before: AccountRulesThen, after: AccountRulesThen, tools: readonly LoggedTool[]): RuleChange[] {
  const changes: RuleChange[] = [];
  for (const ability of ABILITY_IDS) {
    const apis = tools.filter((tool) => tool.ability === ability);
    const then = (account: AccountRulesThen): RuleThen => {
      const own = shownRule(account, ability);
      return { own, held: applyPolicy(own, sharedPolicy(apis.map(({ api }) => policyOf(account.policy, api, ability)))) };
    };
    const moved = ruleMoved(then(before), then(after));
    if (moved) changes.push({ ability, api: null, label: abilityLabel(provider, ability), ...moved });
  }
  const abilities = [...changes];
  for (const { api, title, ability } of tools) {
    const then = (account: AccountRulesThen): RuleThen => {
      const own = shownApiRule(account, api, ability);
      return { own, held: applyPolicy(own, policyOf(account.policy, api, ability)) };
    };
    const moved = ruleMoved(then(before), then(after));
    if (!moved) continue;
    const follows = ![before, after].some((account) => hasApiRule(account, api, ability));
    const samePolicy = isDeepStrictEqual(policyOf(before.policy, api, ability), policyOf(after.policy, api, ability));
    if (follows && (samePolicy || abilities.some((one) => one.ability === ability && one.from === moved.from && one.to === moved.to))) continue;
    changes.push({ ability: null, api, label: title, ...moved });
  }
  return changes;
}

/** Whose line it is: an account's, or a custom plugin's. */
export type LoggedPlugin = { accountId: string; mcpServerId?: undefined } | { mcpServerId: string; accountId?: undefined };

/** Who changed the rules: a person, or an agent in their run. */
export interface ChangedBy {
  userId: string | null;
  runId?: string | null;
  /** The workspace's policy changed what holds, not the plugin's own rules. */
  policy?: boolean;
}

/** The longest a label is kept: a custom plugin's tool names itself. */
const LABEL_MAX = 120;

/** A label as it is kept, and told to an agent: on one line, and not too long. */
export const lineLabel = (label: string): string => clipText(seenLine(label), LABEL_MAX) || 'A tool';

/** Writes lines, in the transaction that makes the changes and holds their plugins. Each plugin's stay in the order they're given. */
export async function recordRuleChanges(manager: Database, workspaceId: string, lines: ReadonlyArray<RuleChange & LoggedPlugin>, by: ChangedBy): Promise<void> {
  if (!lines.length) return;
  const seen = new Map<string, number>();
  const place = lines.map((line) => {
    const id = line.accountId ?? line.mcpServerId;
    const at = seen.get(id) ?? 0;
    seen.set(id, at + 1);
    return at;
  });
  // One save's lines share a millisecond of their own, the first one newest in it: `at` tells saves
  // apart, and a save is newer than the one it waited for, however fast or whatever the clock did.
  await manager.query(
    `WITH t AS MATERIALIZED (SELECT date_trunc('milliseconds', clock_timestamp()) AS "now")
     INSERT INTO "plugin_rule_changes" ("workspace_id", "user_id", "run_id", "by_policy", "account_id", "mcp_server_id", "ability", "api", "label", "from_rule", "to_rule", "created_at")
     SELECT $1, $2, $3, $4, c."account_id", c."mcp_server_id", c."ability", c."api", c."label", c."from_rule", c."to_rule",
            greatest(t."now", date_trunc('milliseconds', coalesce(a."created_at", m."created_at")) + interval '1 millisecond') + (999 - least(c."place", 999)) * interval '1 microsecond'
       FROM t CROSS JOIN unnest($5::uuid[], $6::uuid[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::int[])
              AS c("account_id", "mcp_server_id", "ability", "api", "label", "from_rule", "to_rule", "place")
            LEFT JOIN LATERAL (SELECT r."created_at" FROM "plugin_rule_changes" r WHERE r."account_id" = c."account_id" ORDER BY r."created_at" DESC LIMIT 1) a ON true
            LEFT JOIN LATERAL (SELECT r."created_at" FROM "plugin_rule_changes" r WHERE r."mcp_server_id" = c."mcp_server_id" ORDER BY r."created_at" DESC LIMIT 1) m ON true`,
    [
      workspaceId,
      by.userId,
      by.runId ?? null,
      by.policy ?? false,
      lines.map((line) => line.accountId ?? null),
      lines.map((line) => line.mcpServerId ?? null),
      lines.map((line) => line.ability),
      lines.map((line) => line.api),
      lines.map((line) => lineLabel(line.label)),
      lines.map((line) => line.from),
      lines.map((line) => line.to),
      place,
    ],
  );
}

/** A change as a plugin's page has it. */
export interface RuleChangeView extends RuleChange {
  /** Null: someone who isn't on this server any more. */
  by: { userId: string; name: string } | null;
  /** An agent made it, in a run for that person. */
  agent: boolean;
  /** The workspace's policy changed what holds, not the plugin's own rules. */
  policy: boolean;
  at: string;
}

export interface RuleHistory {
  ruleChanges: RuleChangeView[];
  /** When its rules last changed; null: not since lines are kept. */
  changedAt: string | null;
}

/** How many lines a plugin's page has: the newest. */
export const RULE_CHANGES_SHOWN = 20;

/** A plugin's newest lines, for who may see the plugin whole. */
export async function ruleChangesOf(db: Database, plugin: LoggedPlugin): Promise<RuleHistory> {
  const rows: Array<{
    ability: AbilityId | null;
    api: string | null;
    label: string;
    from_rule: PluginRule;
    to_rule: PluginRule;
    user_id: string | null;
    user_name: string | null;
    agent: boolean;
    by_policy: boolean;
    created_at: Date;
  }> = await db.query(
    `SELECT c."ability", c."api", c."label", c."from_rule", c."to_rule", c."user_id", u."name" AS "user_name", c."run_id" IS NOT NULL AS "agent", c."by_policy", c."created_at"
       FROM "plugin_rule_changes" c LEFT JOIN "users" u ON u."id" = c."user_id"
      WHERE c.${plugin.accountId ? '"account_id"' : '"mcp_server_id"'} = $1 ORDER BY c."created_at" DESC LIMIT ${RULE_CHANGES_SHOWN}`,
    [plugin.accountId ?? plugin.mcpServerId],
  );
  const ruleChanges = rows.map((row) => ({
    ability: row.ability,
    api: row.api,
    label: row.label,
    from: row.from_rule,
    to: row.to_rule,
    by: row.user_id ? { userId: row.user_id, name: row.user_name ?? '' } : null,
    agent: row.agent,
    policy: row.by_policy,
    at: new Date(row.created_at).toISOString(),
  }));
  return { ruleChanges, changedAt: ruleChanges[0]?.at ?? null };
}
