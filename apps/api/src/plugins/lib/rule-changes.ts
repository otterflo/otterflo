// Whether a change of a plugin's rules, or of who may use it, gives agents more
// (contracts/plugins.md, "With an API key"). Rules are compared by what a call gets before and
// after, for every ability and every tool, in Auto and in the modes where changes ask. So a rule
// taken away counts as the one that holds then, and a tool's rule and its ability's count together.
// Framework-free.
import { isDeepStrictEqual } from 'node:util';
import { looserRule, wider } from '../../auth/lib/looser.js';
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import type { AccountMail } from '../entities/plugin-account.entity.js';
import { ABILITY_IDS, abilityOf, accountApiRule, accountRule, type AccountRules, type SettledRule, settleRule } from './abilities.js';

type Api = Parameters<typeof abilityOf>[0] & { api: string };

/** What each ability and each tool gets, always in the same order. */
function answers(account: AccountRules, apis: readonly Api[]): SettledRule[] {
  return [false, true].flatMap((strict) =>
    [
      ...ABILITY_IDS.map((ability) => accountRule(account, ability, strict)),
      ...apis.flatMap((api) => {
        // A call that only reads goes by the rule for reading.
        const abilities = api.writes === 'sometimes' ? [abilityOf(api), abilityOf(api, false)] : [abilityOf(api)];
        return abilities.map((ability) => accountApiRule(account, api.api, ability, strict));
      }),
    ].map((rule) => settleRule(rule, strict)),
  );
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
  const had = answers(before, apis);
  return answers(after, apis).some((rule, at) => looserRule(had[at]!, rule));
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
