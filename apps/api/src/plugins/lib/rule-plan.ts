// What a person asked an agent to change in what agents may do with an account (contracts/plugins.md,
// "Asked for in a chat"): the rules after it, a line for each one that changes, whether agents get
// more by it, the words of the card that asks the person then, and what else still asks. The agent
// says which rules and what to set them to; every word on the card is Otterflo's. Framework-free.
import { looserRule } from '../../auth/lib/looser.js';
import { insideCurly, nameInQuotes, seenLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';
import type { CardText } from '../../mcp/lib/approval-text.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { applyPolicy, permits, policyOf, type PolicyTools, sharedPolicy } from '../../plugin-policy/lib/policy.js';
import {
  abilitiesWithApis,
  ABILITY_IDS,
  type AbilityId,
  abilityLabel,
  type abilityOf,
  abilityTakes,
  type AccountRules,
  type PluginRule,
  RULE_NAMES,
  type SettledRule,
  settleRule,
  shownApiRule,
} from './abilities.js';
import { providerWord } from './account-names.js';
import { type AskedRules, looserAccountRules, looserCalls, rulesAsked } from './rule-changes.js';
import { accountRuleChanges, type AccountRulesThen, type LoggedTool, loggedTools, type RuleChange } from './rule-log.js';

type Api = Parameters<typeof abilityOf>[0] & { api: string; title: string };

/** One change of a call: an ability's rule, or one tool's. */
export interface AskedChange {
  ability?: AbilityId;
  api?: string;
  rule: PluginRule;
}

/** Why the workspace's policy doesn't let a rule be set, and who can change that. */
function policyText(what: string, held: { kind: 'lock' | 'floor'; rule: PluginRule }, rule: PluginRule): string {
  const where = 'in Plugins › Workspace policy';
  return held.kind === 'lock'
    ? `Your workspace locks ${what} at ${RULE_NAMES[held.rule]}, so it can't be changed on an account. An owner or admin can change that ${where}.`
    : `Your workspace holds ${what} at ${RULE_NAMES[held.rule]} or stricter, so it can't be ${RULE_NAMES[rule]}. An owner or admin can change that ${where}.`;
}

/** A call's changes as the rules they set; a `ToolError` that says what's wrong when the account can't have them. */
export function readChanges(changes: readonly AskedChange[], account: { name: string; provider: string; policy: PolicyTools }, apis: readonly Api[]): AskedRules {
  const tools = loggedTools(apis);
  const abilities = abilitiesWithApis(account.provider, tools.map((tool) => tool.ability));
  const rules: Partial<Record<AbilityId, PluginRule>> = {};
  const apiRules: Record<string, PluginRule> = {};
  for (const { ability: id, api, rule } of changes) {
    if ((id === undefined) === (api === undefined)) throw new ToolError('Each change names one of the two: an ability, or one API with api.');
    const ability = id === undefined ? null : abilities.find((one) => one.id === id);
    const tool = api === undefined ? null : tools.find((one) => one.api === api);
    const name = nameInQuotes(account.name);
    if (ability === undefined) throw new ToolError(`${name} has no ability ${id}. It has ${abilities.map((one) => one.id).join(', ')}.`);
    if (tool === undefined) throw new ToolError(`${name} has no API ${api}. Use find_plugin_apis with plugin to see its APIs.`);
    if (ability ? rules[ability.id] : Object.hasOwn(apiRules, api!)) throw new ToolError(`${id ?? api} is in changes twice. Send it once, with the rule it should have.`);
    const kind = ability ? ability.id : tool!.ability;
    const what = nameInQuotes(ability ? ability.label : seenLine(tool!.title) || tool!.api, 120);
    const takes = abilityTakes(kind);
    if (!takes.includes(rule)) throw new ToolError(`${what} takes ${takes.map((one) => `${one} (${RULE_NAMES[one]})`).join(' or ')} only: money never moves without a person.`);
    const held = ability ? sharedPolicy(tools.filter((one) => one.ability === kind).map((one) => policyOf(account.policy, one.api, kind))) : policyOf(account.policy, api!, kind);
    if (held && !permits(held, rule)) throw new ToolError(policyText(what, held, rule));
    if (ability) rules[ability.id] = rule;
    else apiRules[api!] = rule;
  }
  return { rules, apiRules };
}

export interface RulePlan {
  /** The account's own rules after it. */
  after: AccountRules;
  /** A line for each rule that changes, those that give agents more first. */
  changes: RuleChange[];
  /** Agents get more by it, so the person says yes on a card first. */
  looser: boolean;
  /** Tools that would open in a way no line says: nothing is changed then, and nobody is asked. */
  unsaid: LoggedTool[];
}

/** What a request would do to an account's rules as they are now, with the workspace's policy on the app's tools. */
export function planRules(provider: string, account: AccountRulesThen, asked: AskedRules, apis: readonly Api[]): RulePlan {
  const before: AccountRules = { rules: account.rules, api_rules: account.api_rules };
  const after = rulesAsked(before, asked, apis);
  const tools = loggedTools(apis);
  const lines = accountRuleChanges(provider, account, { ...after, policy: account.policy }, tools);
  const opens = (line: RuleChange) => looserRule(line.from, line.to);
  const more = looserCalls(before, after, apis);
  // What opens is said by its tool's line or by its ability's, when that line goes as far.
  const said = (call: (typeof more)[number]) =>
    lines.some((line) => opens(line) && (line.api === null ? line.ability === call.ability : line.api === call.api) && !looserRule(settleRule(line.to, call.strict), call.rule));
  const unsaid = new Set(more.filter((call) => !said(call)).map((call) => call.api));
  return {
    after,
    changes: [...lines.filter(opens), ...lines.filter((line) => !opens(line))],
    looser: looserAccountRules(before, after, apis) || lines.some(opens),
    unsaid: tools.filter((tool) => unsaid.has(tool.api)),
  };
}

/** Most letters of a card's title and details: what an approval keeps of them (runs/lib/run-event-data.ts). */
const TITLE_MAX = 200;
const DETAILS_MAX = 500;

/** Whom the rules hold for: said on every card, so nobody takes them for one chat's or one agent's. */
const HOLDS_FOR = 'For every agent and routine, for everyone who can use it.';

/** An account as a card names it. */
interface NamedAccount {
  name: string;
  provider: string;
}

/** The account as the card names it, in quotes nothing in its name closes, with its app where the name doesn't say it. */
function accountOnCard({ name, provider }: NamedAccount): string {
  const seen = insideCurly(seenLine(name));
  const app = providerWord(provider);
  return `“${seen}”${seen.toLowerCase().includes(app.toLowerCase()) ? '' : ` (${app})`}`;
}

/**
 * Whether a card for this account could be taken for one for another of them: names of one app can
 * differ by a character nobody sees, and names in two apps by nothing.
 */
export function readsAsAnother(account: NamedAccount, others: readonly NamedAccount[]): boolean {
  const read = (one: NamedAccount) => accountOnCard(one).normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/[\s\u2800]+/g, ' ').toLowerCase();
  const words = read(account);
  return others.some((other) => read(other) === words);
}

/** The card's words for these lines; null when they don't fit on one, since none is ever cut. */
export function ruleCard(account: NamedAccount, changes: readonly RuleChange[], tools: readonly LoggedTool[]): CardText | null {
  const key = (label: string) => seenLine(label).toLowerCase();
  // An ability or another tool with the same words: the tool's id tells it apart.
  const words = [...ABILITY_IDS.map((ability) => key(abilityLabel(account.provider, ability))), ...tools.map((tool) => key(tool.title))];
  const label = (change: RuleChange): string => {
    const seen = seenLine(change.label);
    if (change.api === null) return seen;
    if (!seen) return change.api;
    return words.filter((one) => one === key(change.label)).length > 1 ? `${seen} (${change.api})` : seen;
  };
  // How many there are is in the title: some places show a card's first lines, or its title alone.
  const title = `Change ${changes.length > 1 ? `${changes.length} rules for ` : ''}what agents may do in ${accountOnCard(account)}?`;
  const details = [...changes.map((change) => `${label(change)}: ${RULE_NAMES[change.from]} → ${RULE_NAMES[change.to]}`), HOLDS_FOR].join('\n');
  return clipText(title, TITLE_MAX) === title && clipText(details, DETAILS_MAX) === details ? { title, details } : null;
}

/** Most tools named apart in `stillAsks`. */
const NAMED_TOOLS = 10;

/**
 * Otterflo's own sentences on what else decides, for the agent to pass on: tools of the abilities
 * asked for that the workspace holds or that have another rule of their own, and, for what is to run
 * without asking, the chat's own reasons to ask.
 */
export function stillAsks(now: {
  /** The account's rules after the change, with the workspace's policy on the app's tools. */
  account: AccountRulesThen;
  asked: AskedRules;
  tools: readonly LoggedTool[];
  /** The rule this chat's agent has for using plugins at all, as its mode settles it. */
  plugins: SettledRule;
  /** The chat asks before every change ("Ask before changes"). */
  asksFirst: boolean;
  /** The agent's mode asks before changes, so Allow in Auto asks. */
  strict: boolean;
}): string[] {
  const { account, asked, tools } = now;
  const apart = tools.flatMap(({ api, title, ability }) => {
    const rule = asked.rules[ability];
    if (!rule || Object.hasOwn(asked.apiRules, api)) return [];
    const own = shownApiRule(account, api, ability);
    const held = applyPolicy(own, policyOf(account.policy, api, ability));
    if (held === rule) return [];
    const name = nameInQuotes(seenLine(title) || api, 120);
    return [held === own ? `${name} has a rule of its own: ${RULE_NAMES[own]}.` : `Your workspace holds ${name} at ${RULE_NAMES[held]}.`];
  });
  const more = apart.length - NAMED_TOOLS;
  const sentences = [...apart.slice(0, NAMED_TOOLS), ...(more > 0 ? [`${more} more ${more === 1 ? 'tool has' : 'tools have'} another rule than their ability.`] : [])];

  const abilityOfTool = new Map(tools.map((tool) => [tool.api, tool.ability]));
  const open = [...Object.entries(asked.rules), ...Object.entries(asked.apiRules).map(([api, rule]) => [abilityOfTool.get(api) ?? 'change', rule] as const)].filter(
    ([, rule]) => rule === 'allowed' || rule === 'needs_approval',
  ) as Array<[AbilityId, 'allowed' | 'needs_approval']>;
  if (!open.length) return sentences;
  if (now.plugins === 'off') sentences.push("The tool rule for plugins is Blocked, so agents can't use any of them here.");
  if (now.plugins === 'ask') sentences.push('The tool rule for plugins is Ask first, so a call still asks.');
  const changes = open.filter(([ability]) => ability !== 'read');
  if (now.asksFirst && changes.length) sentences.push('This chat is set to Ask before changes, so a change still asks here.');
  else if (now.strict && open.some(([, rule]) => rule === 'needs_approval')) sentences.push("This chat's mode asks before changes, so Allow in Auto still asks here.");
  return sentences;
}
