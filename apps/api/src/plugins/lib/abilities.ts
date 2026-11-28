// What agents may do with an account, one rule per ability (contracts/plugins.md, "Rules"), and
// which W120 group a provider is in ("Groups"). Which ability an API is comes from the connect
// service (each API's `ability`), not from a map here. Framework-free.

export const ABILITY_IDS = ['read', 'draft', 'send', 'post', 'message', 'organize', 'delete', 'refund', 'spend', 'change'] as const;
export type AbilityId = (typeof ABILITY_IDS)[number];

export const PLUGIN_RULES = ['allowed', 'ask', 'off'] as const;
export type PluginRule = (typeof PLUGIN_RULES)[number];

export const isAbility = (value: unknown): value is AbilityId => typeof value === 'string' && (ABILITY_IDS as readonly string[]).includes(value);
export const isPluginRule = (value: unknown): value is PluginRule => typeof value === 'string' && (PLUGIN_RULES as readonly string[]).includes(value);

/** The rule an ability has with none set: reads run, changes ask. */
export const defaultAbilityRule = (ability: AbilityId): PluginRule => (ability === 'read' ? 'allowed' : 'ask');

/** The rules an ability takes: money for ads never moves without a person. */
export const abilityTakes = (ability: AbilityId): PluginRule[] => (ability === 'spend' ? ['ask', 'off'] : [...PLUGIN_RULES]);

const STRICT: Record<PluginRule, number> = { allowed: 0, ask: 1, off: 2 };
/** The stricter of two rules. */
export const stricter = (a: PluginRule, b: PluginRule): PluginRule => (STRICT[a] >= STRICT[b] ? a : b);

type Family = 'mail' | 'chat' | 'social' | 'ads' | 'analytics' | 'stripe' | 'shopify' | 'other';

const FAMILY: Record<string, Family> = {
  gmail: 'mail',
  microsoft: 'mail',
  imap: 'mail',
  slack: 'chat',
  discord: 'chat',
  linkedin: 'social',
  x: 'social',
  instagram: 'social',
  facebook: 'social',
  tiktok: 'social',
  'tiktok-business': 'social',
  youtube: 'social',
  reddit: 'social',
  'meta-ads': 'ads',
  'google-ads': 'ads',
  'google-analytics': 'analytics',
  'search-console': 'analytics',
  'google-tag-manager': 'analytics',
  bing: 'analytics',
  stripe: 'stripe',
  shopify: 'shopify',
};

export const familyOf = (provider: string): Family => FAMILY[provider] ?? 'other';

export interface AbilityLabel {
  id: AbilityId;
  label: string;
}

/** A provider's abilities with its labels, and its headline change: W120's "Reads run · sending asks". */
export function abilitiesOf(provider: string, accountName: string): { abilities: AbilityLabel[]; headline: { ability: AbilityId; label: string } | null } {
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
    case 'chat':
      return {
        abilities: [
          { id: 'read', label: 'Read channels and threads' },
          { id: 'post', label: 'Post and reply in channels' },
          { id: 'message', label: 'Send direct messages' },
          { id: 'delete', label: 'Delete messages' },
        ],
        headline: { ability: 'post', label: 'posting' },
      };
    case 'social':
      return {
        abilities: [
          { id: 'read', label: 'Read posts, comments and stats' },
          { id: 'post', label: `Post and reply as ${accountName}` },
          { id: 'delete', label: 'Delete posts and comments' },
          { id: 'message', label: 'Send direct messages' },
        ],
        headline: { ability: 'post', label: 'posting' },
      };
    case 'ads':
      return {
        abilities: [
          { id: 'read', label: 'Read campaigns and reports' },
          { id: 'spend', label: 'Change budgets, bids and campaigns' },
        ],
        headline: { ability: 'spend', label: 'spend changes' },
      };
    case 'analytics':
      return {
        abilities: [
          { id: 'read', label: 'Read reports and settings' },
          { id: 'change', label: provider === 'google-tag-manager' ? 'Change and publish tags' : 'Change settings' },
        ],
        headline: { ability: 'change', label: 'changes' },
      };
    case 'stripe':
      return {
        abilities: [
          { id: 'read', label: 'Read customers, payments and invoices' },
          { id: 'refund', label: 'Refund payments' },
          { id: 'change', label: 'Change customers, invoices and subscriptions' },
        ],
        headline: { ability: 'refund', label: 'refunds' },
      };
    case 'shopify':
      return {
        abilities: [
          { id: 'read', label: 'Read orders, products and customers' },
          { id: 'refund', label: 'Refund orders' },
          { id: 'change', label: 'Change orders, products and inventory' },
        ],
        headline: { ability: 'change', label: 'changes' },
      };
    default:
      return {
        abilities: [
          { id: 'read', label: 'Read' },
          { id: 'change', label: 'Make changes' },
        ],
        headline: { ability: 'change', label: 'changes' },
      };
  }
}

/** The label of "Other changes", for a write the provider's own abilities don't cover. */
export const OTHER_CHANGES: AbilityLabel = { id: 'change', label: 'Other changes' };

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
  gmail: 'email',
  microsoft: 'email',
  imap: 'email',
  github: 'dev_and_chat',
  slack: 'dev_and_chat',
  discord: 'dev_and_chat',
  linkedin: 'social',
  x: 'social',
  instagram: 'social',
  facebook: 'social',
  tiktok: 'social',
  'tiktok-business': 'social',
  youtube: 'social',
  reddit: 'social',
  'meta-ads': 'ads',
  'google-ads': 'ads',
  'google-analytics': 'analytics',
  'search-console': 'analytics',
  'google-tag-manager': 'analytics',
  bing: 'analytics',
  stripe: 'commerce',
  shopify: 'commerce',
  'google-drive': 'files_and_data',
  postgres: 'files_and_data',
};

/** A provider the connect service adds lands in `more` until the table names it (or the service gives its group). */
export const groupOf = (provider: string): PluginGroup => GROUP[provider] ?? 'more';
export const groupOrder = (group: PluginGroup): number => PLUGIN_GROUPS.findIndex((candidate) => candidate.id === group);
