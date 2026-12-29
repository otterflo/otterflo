// What agents may do with an account, one rule per ability (contracts/plugins.md, "Rules"), and
// which W120 group a provider is in ("Groups"). Which ability an API is comes from the connect
// service (each API's `ability`), not from a map here. Framework-free.

export const ABILITY_IDS = ['read', 'draft', 'send', 'post', 'message', 'organize', 'delete', 'refund', 'spend', 'change'] as const;
export type AbilityId = (typeof ABILITY_IDS)[number];

/**
 * `needs_approval` runs in Auto and asks in every other mode; `ask` asks in every mode, Auto
 * included (contracts/plugins.md, "Rules"). A call settles it first (settleRule).
 */
export const PLUGIN_RULES = ['allowed', 'needs_approval', 'ask', 'off'] as const;
export type PluginRule = (typeof PLUGIN_RULES)[number];
/** A rule as a call applies it: Needs approval settled to Allowed or Ask. */
export type SettledRule = Exclude<PluginRule, 'needs_approval'>;
/** The rules' names, as people read them. */
export const RULE_NAMES: Readonly<Record<PluginRule, string>> = { allowed: 'Always allow', needs_approval: 'Allow in Auto', ask: 'Ask first', off: 'Blocked' };

export const isAbility = (value: unknown): value is AbilityId => typeof value === 'string' && (ABILITY_IDS as readonly string[]).includes(value);
export const isPluginRule = (value: unknown): value is PluginRule => typeof value === 'string' && (PLUGIN_RULES as readonly string[]).includes(value);

/**
 * Abilities that change an account but run with no rule set (decided 2026-12-08, contracts/plugins.md,
 * "Rules"): a draft stays in the mailbox until a person sends it, and organizing (labels, archive,
 * moves) can be put back. Sending, posting, messages, other changes, deletes, refunds and spend ask.
 */
export const AUTO_ABILITIES: ReadonlySet<AbilityId> = new Set(['draft', 'organize']);

/**
 * The rule an ability has with none set: reads run, drafts and organizing run, other changes ask.
 * `strict`: the caller's mode is Ask before changes or Accept edits, where every change with no
 * rule of its own asks, as it did before Auto.
 */
export const defaultAbilityRule = (ability: AbilityId, strict = false): SettledRule =>
  ability === 'read' || (!strict && AUTO_ABILITIES.has(ability)) ? 'allowed' : 'ask';

/** The rules an ability takes: money for ads never moves without a person, in any mode. */
export const abilityTakes = (ability: AbilityId): PluginRule[] => (ability === 'spend' ? ['ask', 'off'] : [...PLUGIN_RULES]);

/**
 * Needs approval as the caller's mode makes it: Allowed in Auto (and Full access), Ask in the
 * modes where changes ask (`strict`: Ask before changes, Accept edits).
 */
export const settleRule = (rule: PluginRule, strict: boolean): SettledRule => (rule === 'needs_approval' ? (strict ? 'ask' : 'allowed') : rule);

/** An account's own rules, by ability and by API id. */
export interface AccountRules {
  rules: Record<string, string>;
  api_rules: Record<string, string>;
}

const takesRule = (ability: AbilityId, set: unknown): set is PluginRule => isPluginRule(set) && abilityTakes(ability).includes(set);

/** An account's rule for an ability: its own, else the default (the strict modes' with `strict`, defaultAbilityRule). */
export function accountRule(account: Pick<AccountRules, 'rules'>, ability: AbilityId, strict = false): PluginRule {
  const set = account.rules?.[ability];
  return takesRule(ability, set) ? set : defaultAbilityRule(ability, strict);
}

/**
 * A tool's rule on an account: its own, if someone set one its ability takes, else its ability's.
 * Needs approval is still to be settled by the caller's mode.
 */
export function accountApiRule(account: AccountRules, api: string, ability: AbilityId, strict = false): PluginRule {
  const set = account.api_rules?.[api];
  return takesRule(ability, set) ? set : accountRule(account, ability, strict);
}

/**
 * The rules as people read them: a rule that isn't the same in every mode is Needs approval, so a
 * draft or an organizing change with no rule set is, which runs in Auto and asks in the modes where
 * changes ask.
 */
const shown = (rule: (strict: boolean) => PluginRule): PluginRule => (rule(false) === rule(true) ? rule(false) : 'needs_approval');

/** An account's rule for an ability as people read it. */
export const shownRule = (account: Pick<AccountRules, 'rules'>, ability: AbilityId): PluginRule => shown((strict) => accountRule(account, ability, strict));

/** A tool's rule on an account as people read it. */
export const shownApiRule = (account: AccountRules, api: string, ability: AbilityId): PluginRule => shown((strict) => accountApiRule(account, api, ability, strict));

/** Whether someone set an account a rule for an ability, one the ability takes. */
export const hasRule = (account: Pick<AccountRules, 'rules'>, ability: AbilityId): boolean => takesRule(ability, account.rules?.[ability]);

/** Whether someone set one of an account's tools a rule of its own, one its ability takes. */
export const hasApiRule = (account: Pick<AccountRules, 'api_rules'>, api: string, ability: AbilityId): boolean => takesRule(ability, account.api_rules?.[api]);

const STRICT: Record<PluginRule, number> = { allowed: 0, needs_approval: 1, ask: 2, off: 3 };
/** The stricter of two rules. */
export const stricter = <T extends PluginRule>(a: T, b: T): T => (STRICT[a] >= STRICT[b] ? a : b);

type Family = 'mail' | 'docs' | 'other';

/** Providers whose abilities have their own words; any other has the generic ones, from its APIs. */
const FAMILY: Record<string, Family> = {
  imap: 'mail',
  notion: 'docs',
};

export const familyOf = (provider: string): Family => FAMILY[provider] ?? 'other';

export interface AbilityLabel {
  id: AbilityId;
  label: string;
}

/**
 * Each ability's words for a provider without its own: what an API the connect service labels
 * with it does. `change` is "Make changes" here and "Other changes" beside a provider's own list.
 */
export const GENERIC_ABILITY_LABELS: Record<AbilityId, string> = {
  read: 'Read',
  draft: 'Write drafts',
  send: 'Send',
  post: 'Post and reply',
  message: 'Send direct messages',
  organize: 'Organize',
  delete: 'Delete',
  refund: 'Refund payments',
  spend: 'Change budgets and spend',
  change: 'Make changes',
};

/** A provider's abilities with its labels, and its headline change: W120's "Reads run · sending asks". */
export function abilitiesOf(provider: string): { abilities: AbilityLabel[]; headline: { ability: AbilityId; label: string } | null } {
  switch (familyOf(provider)) {
    case 'mail':
      return {
        abilities: [
          { id: 'read', label: 'Read email and attachments' },
          { id: 'draft', label: 'Write drafts' },
          { id: 'send', label: 'Send email and replies' },
          { id: 'organize', label: 'Archive, label and move' },
          { id: 'delete', label: 'Delete email' },
        ],
        headline: { ability: 'send', label: 'sending' },
      };
    case 'docs':
      return {
        abilities: [
          { id: 'read', label: 'Read pages and databases' },
          { id: 'change', label: 'Create and edit pages' },
        ],
        headline: { ability: 'change', label: 'changes' },
      };
    default:
      return {
        abilities: [
          { id: 'read', label: GENERIC_ABILITY_LABELS.read },
          { id: 'change', label: GENERIC_ABILITY_LABELS.change },
        ],
        headline: { ability: 'change', label: 'changes' },
      };
  }
}

/** The label of "Other changes", for a write the provider's own abilities don't cover. */
export const OTHER_CHANGES: AbilityLabel = { id: 'change', label: 'Other changes' };

/**
 * The abilities an account shows: its provider's, then any other its APIs carry (a provider that
 * comes back through the connect service with a `spend` or `post` API needs no change here), in
 * ABILITY_IDS' order, with the generic words. A `change` beyond the provider's own list is
 * "Other changes".
 */
export function abilitiesWithApis(provider: string, apiAbilities: Iterable<AbilityId>): AbilityLabel[] {
  const { abilities } = abilitiesOf(provider);
  const listed = new Set(abilities.map((ability) => ability.id));
  const extra = [...new Set(apiAbilities)]
    .filter((id) => !listed.has(id))
    .sort((a, b) => ABILITY_IDS.indexOf(a) - ABILITY_IDS.indexOf(b))
    .map((id) => (id === 'change' ? OTHER_CHANGES : { id, label: GENERIC_ABILITY_LABELS[id] }));
  return [...abilities, ...extra];
}

/** An ability's words for a provider: its own, else the generic ones ("Other changes" for a change it doesn't list). */
export const abilityLabel = (provider: string, ability: AbilityId): string =>
  abilitiesOf(provider).abilities.find((candidate) => candidate.id === ability)?.label ?? (ability === 'change' ? OTHER_CHANGES.label : GENERIC_ABILITY_LABELS[ability]);

/**
 * Which ability one call of an API is (contracts/plugins.md, "Rules"): the connect service names
 * it. An API that never writes, or a `sometimes` API whose check says this input only reads, is
 * `read`; a write the service calls `read`, or an ability Otterflo doesn't know, counts as
 * `change`, so it asks like any change.
 */
export function abilityOf(api: { ability: string; writes: 'never' | 'always' | 'sometimes' }, writesNow: boolean | null = null): AbilityId {
  if (api.writes === 'never' || writesNow === false) return 'read';
  if (!isAbility(api.ability) || api.ability === 'read') return 'change';
  return api.ability;
}

// --- groups (W120) ------------------------------------------------------------------------------

export const PLUGIN_GROUPS = [
  { id: 'email', title: 'Email' },
  { id: 'dev_and_chat', title: 'Dev and chat' },
  { id: 'social', title: 'Social' },
  { id: 'ads', title: 'Ads' },
  { id: 'analytics', title: 'Analytics' },
  { id: 'commerce', title: 'Commerce' },
  { id: 'files_and_data', title: 'Files and data' },
  { id: 'more', title: 'More' },
] as const;
export type PluginGroup = (typeof PLUGIN_GROUPS)[number]['id'];

const GROUP: Record<string, PluginGroup> = {
  imap: 'email',
  github: 'dev_and_chat',
  notion: 'files_and_data',
  postgres: 'files_and_data',
};

/** A provider the connect service adds lands in `more` until the table names it (or the service gives its group). */
export const groupOf = (provider: string): PluginGroup => GROUP[provider] ?? 'more';
export const groupOrder = (group: PluginGroup): number => PLUGIN_GROUPS.findIndex((candidate) => candidate.id === group);
