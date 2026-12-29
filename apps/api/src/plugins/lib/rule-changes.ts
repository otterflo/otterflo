// Whether a change of a plugin's rules, or of who may use it, gives agents more
// (contracts/plugins.md, "With an API key"). Rules are compared by what a call gets before and
// after, for every ability and every tool, in Auto and in the modes where changes ask. So a rule
// taken away counts as the one that holds then, and a tool's rule and its ability's count together.
// Framework-free.
import { isDeepStrictEqual } from 'node:util';
import { looserRule, wider } from '../../auth/lib/looser.js';
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import type { AccountMail } from '../entities/plugin-account.entity.js';
import { ABILITY_IDS, type AbilityId, abilityOf, accountApiRule, accountRule, type AccountRules, hasApiRule, type PluginRule, type SettledRule, settleRule, shownRule } from './abilities.js';

type Api = Parameters<typeof abilityOf>[0] & { api: string };

/** What a rule comes down to: an ability's, or one tool's for a call that counts as an ability, in Auto or in the modes where changes ask (`strict`). */
export interface RuledCall {
  ability: AbilityId;
  /** Null: the ability itself. */
  api: string | null;
  strict: boolean;
  rule: SettledRule;
}

/** What each ability and each tool gets, always in the same order. */
function answers(account: AccountRules, apis: readonly Api[]): RuledCall[] {
  return [false, true].flatMap((strict) =>
    [
      ...ABILITY_IDS.map((ability) => ({ ability, api: null, rule: accountRule(account, ability, strict) })),
      ...apis.flatMap((api) => {
        // A call that only reads goes by the rule for reading.
        const abilities = api.writes === 'sometimes' ? [abilityOf(api), abilityOf(api, false)] : [abilityOf(api)];
        return abilities.map((ability) => ({ ability, api: api.api, rule: accountApiRule(account, api.api, ability, strict) }));
      }),
    ].map((answer) => ({ ...answer, strict, rule: settleRule(answer.rule, strict) })),
  );
}

/** Where new rules let agents do more with an account than they had, with what they get there now. */
export function looserCalls(before: AccountRules, after: AccountRules, apis: readonly Api[]): RuledCall[] {
  const had = answers(before, apis);
  return answers(after, apis).filter((now, at) => looserRule(had[at]!.rule, now.rule));
}

/**
 * Whether new rules let agents do more with an account. A tool's own Ask or Off isn't lost either,
 * though its ability holds the tool now: it would run once someone opens that. `apis`: its
 * provider's; without them there is no telling what a tool's rule holds back, so any change counts.
 */
export function looserAccountRules(before: AccountRules, after: AccountRules, apis: readonly Api[]): boolean {
  if (isDeepStrictEqual(before, after)) return false;
  if (!apis.length) return true;
  if (Object.entries(before.api_rules).some(([api, rule]) => (rule === 'ask' || rule === 'off') && !after.api_rules[api])) return true;
  return looserCalls(before, after, apis).length > 0;
}

/** The rules a person asked an agent to set, by ability and by tool: each one the account's app has, and takes. */
export interface AskedRules {
  rules: Readonly<Partial<Record<AbilityId, PluginRule>>>;
  apiRules: Readonly<Record<string, PluginRule>>;
}

/**
 * An account's rules with what an agent was asked to set, and nothing else (contracts/plugins.md,
 * "Asked for in a chat"): a rule that holds already isn't set again, and a tool nobody named keeps
 * its own. A tool gets a rule of its own unless it follows its ability to the same one. One that had
 * its own keeps having one, so its ability opening later leaves it, unless it is opened as far as its
 * ability: then it follows again, and what tightens the ability tightens it too.
 */
export function rulesAsked(account: AccountRules, asked: AskedRules, apis: readonly Api[]): AccountRules {
  const rules = { ...account.rules };
  for (const [ability, rule] of Object.entries(asked.rules)) if (shownRule(account, ability as AbilityId) !== rule) rules[ability] = rule;
  const apiRules = { ...account.api_rules };
  for (const api of apis) {
    if (!Object.hasOwn(asked.apiRules, api.api)) continue;
    const rule = asked.apiRules[api.api]!;
    const ability = abilityOf(api);
    const had = hasApiRule(account, api.api, ability);
    if (had && account.api_rules[api.api] === rule) continue;
    if (shownRule({ rules }, ability) === rule && (!had || rule === 'allowed')) delete apiRules[api.api];
    else apiRules[api.api] = rule;
  }
  return { rules, api_rules: apiRules };
}

/** A team, or one folder in it, that may use a plugin. */
export interface UseEntry {
  teamId: string;
  subpath: string | null;
}

/** Whether a plugin reaches a team or a folder it didn't: a team counts for its folders, a folder for those in it. */
export const widerUse = (before: readonly UseEntry[], after: readonly UseEntry[]): boolean =>
  wider(before, after, (had, now) => had.teamId === now.teamId && (had.subpath === null || (now.subpath !== null && isAtOrInside(now.subpath, had.subpath))));

/** Whether a mailbox's login names a server, or a user there, that it didn't: its saved password goes where the login says. */
export const namesOtherServers = (before: AccountMail, after: AccountMail): boolean =>
  (['imap', 'smtp'] as const).some((server) => after[server] !== null && !isDeepStrictEqual(before[server], after[server]));
