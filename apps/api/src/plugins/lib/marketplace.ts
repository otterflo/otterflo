// Discover, the Plugins activity's marketplace (contracts/lookups.md, "5. Discover"): its
// categories, which category each provider is in, the words on an app's page, which built-in
// lookups a provider's account can answer instead, and the pure rules behind Popular and the
// Connected tab. Framework-free.
import { DATABASE_READ_TOOLS, GITHUB_CHANGE_TOOLS, GITHUB_READ_TOOLS } from './catalog-counts.js';

export const MARKETPLACE_CATEGORIES = [
  { id: 'communication', title: 'Communication' },
  { id: 'sales_crm', title: 'Sales/CRM' },
  { id: 'marketing', title: 'Marketing' },
  { id: 'projects_tasks', title: 'Projects/Tasks' },
  { id: 'files_documents', title: 'Files/Documents' },
  { id: 'customer_support', title: 'Customer support' },
  { id: 'payments', title: 'Payments' },
  { id: 'finance_accounting', title: 'Finance/Accounting' },
  { id: 'developer_tools', title: 'Developer tools' },
  { id: 'data_analytics', title: 'Data/Analytics' },
  { id: 'design', title: 'Design' },
  { id: 'hr_recruiting', title: 'HR/Recruiting' },
  { id: 'other', title: 'Other' },
] as const;
export type MarketplaceCategory = (typeof MARKETPLACE_CATEGORIES)[number]['id'];

/** The pseudo-category of the built-in lookups: first after "All apps". */
export const LOOKUPS_CATEGORY = { id: 'lookups', title: 'Built-in Lookups' } as const;

export const isMarketplaceCategory = (value: unknown): value is MarketplaceCategory =>
  typeof value === 'string' && MARKETPLACE_CATEGORIES.some((category) => category.id === value);

interface ProviderInfo {
  name: string;
  category: MarketplaceCategory;
  /** The app page's line under the name, and the card's: "CRM and marketing". */
  summary: string;
  /** The app page's Made by; null when nobody else makes it (this server's own mail client). */
  madeBy: string | null;
}

const info = (name: string, category: MarketplaceCategory, summary: string, madeBy: string | null = name): ProviderInfo => ({ name, category, summary, madeBy });

/** The marketplace's table: every provider Otterflo connects or plans to, by category. */
const PROVIDERS: Record<string, ProviderInfo> = {
  gmail: info('Gmail', 'communication', 'Email', 'Google'),
  microsoft: info('Microsoft 365', 'communication', 'Email and calendar', 'Microsoft'),
  imap: info('Email (IMAP)', 'communication', 'Email', null),
  slack: info('Slack', 'communication', 'Messaging'),
  discord: info('Discord', 'communication', 'Messaging'),
  'google-calendar': info('Google Calendar', 'communication', 'Calendar', 'Google'),
  hubspot: info('HubSpot', 'sales_crm', 'CRM and marketing'),
  salesforce: info('Salesforce', 'sales_crm', 'CRM'),
  'google-contacts': info('Google Contacts', 'sales_crm', 'Contacts', 'Google'),
  linkedin: info('LinkedIn', 'marketing', 'Social'),
  x: info('X', 'marketing', 'Social'),
  instagram: info('Instagram', 'marketing', 'Social', 'Meta'),
  facebook: info('Facebook', 'marketing', 'Social', 'Meta'),
  tiktok: info('TikTok', 'marketing', 'Social video'),
  'tiktok-business': info('TikTok for Business', 'marketing', 'Ads', 'TikTok'),
  youtube: info('YouTube', 'marketing', 'Video', 'Google'),
  reddit: info('Reddit', 'marketing', 'Communities'),
  'meta-ads': info('Meta Ads', 'marketing', 'Ads', 'Meta'),
  'google-ads': info('Google Ads', 'marketing', 'Ads', 'Google'),
  hootsuite: info('Hootsuite', 'marketing', 'Social scheduling'),
  'google-business': info('Google Business Profile', 'marketing', 'Local listings', 'Google'),
  linear: info('Linear', 'projects_tasks', 'Issues'),
  jira: info('Jira', 'projects_tasks', 'Issues', 'Atlassian'),
  asana: info('Asana', 'projects_tasks', 'Projects'),
  notion: info('Notion', 'files_documents', 'Docs and wikis'),
  'google-drive': info('Google Drive', 'files_documents', 'Files', 'Google'),
  dropbox: info('Dropbox', 'files_documents', 'Files'),
  zendesk: info('Zendesk', 'customer_support', 'Support'),
  intercom: info('Intercom', 'customer_support', 'Support'),
  stripe: info('Stripe', 'payments', 'Payments'),
  shopify: info('Shopify', 'payments', 'Store'),
  quickbooks: info('QuickBooks', 'finance_accounting', 'Accounting', 'Intuit'),
  xero: info('Xero', 'finance_accounting', 'Accounting'),
  github: info('GitHub', 'developer_tools', 'Code'),
  cloudflare: info('Cloudflare', 'developer_tools', 'DNS and hosting'),
  postgres: info('Postgres', 'data_analytics', 'Database', null),
  'google-analytics': info('Google Analytics', 'data_analytics', 'Analytics', 'Google'),
  'search-console': info('Google Search Console', 'data_analytics', 'Search', 'Google'),
  'google-tag-manager': info('Google Tag Manager', 'data_analytics', 'Tags', 'Google'),
  bing: info('Bing Webmaster Tools', 'data_analytics', 'Search', 'Microsoft'),
  figma: info('Figma', 'design', 'Design'),
  greenhouse: info('Greenhouse', 'hr_recruiting', 'Recruiting'),
};

/** A provider's name as people know it, when the table has it. */
export const marketplaceName = (provider: string): string | null => PROVIDERS[provider]?.name ?? null;

/**
 * A provider's category: the table's, else the one the connect service gives when the table knows
 * that id, else Other.
 */
export function marketplaceCategoryOf(provider: string, given: string | null = null): MarketplaceCategory {
  const known = PROVIDERS[provider]?.category;
  if (known) return known;
  return isMarketplaceCategory(given) ? given : 'other';
}

export const categoryTitle = (category: string): string =>
  category === LOOKUPS_CATEGORY.id ? LOOKUPS_CATEGORY.title : (MARKETPLACE_CATEGORIES.find((candidate) => candidate.id === category)?.title ?? 'Other');

/** The app page's line: the table's summary, else its category's title. */
export const providerSummary = (provider: string, category: MarketplaceCategory): string => PROVIDERS[provider]?.summary ?? categoryTitle(category);

export const providerMadeBy = (provider: string, name: string): string | null => (provider in PROVIDERS ? PROVIDERS[provider]!.madeBy : name);

// --- built-in lookups a provider's account answers instead ---------------------------------------
// A copy of `answerProviders` in contracts/lookups.md §1 (and the titles of those lookups) until
// `@otterflo/lookups` is on main: then `lookupsAnsweredBy` and the titles come from the package.

/** How many built-in lookups the catalog has (contracts/lookups.md, "The 50 lookups"). */
export const LOOKUP_COUNT = 50;

const LOOKUPS: Record<string, { title: string; category: string }> = {
  company_lookup: { title: 'Look up a company', category: 'lead_gen' },
  person_lookup: { title: 'Look up a person', category: 'lead_gen' },
  people_search: { title: 'Find people', category: 'lead_gen' },
  company_search: { title: 'Find companies', category: 'lead_gen' },
  social_profile: { title: 'Look up a profile', category: 'social' },
  social_posts: { title: "Read a profile's posts", category: 'social' },
  social_search: { title: 'Search social posts', category: 'social' },
  domain_seo: { title: "Check a site's SEO", category: 'search_seo' },
  keyword_research: { title: 'Research keywords', category: 'search_seo' },
  ai_visibility: { title: 'Check AI visibility', category: 'search_seo' },
  store_catalog: { title: "List a store's products", category: 'ecommerce' },
  product_lookup: { title: 'Look up a product', category: 'ecommerce' },
  place_reviews: { title: 'Read place reviews', category: 'travel' },
};

const ANSWERED_BY: Record<string, string[]> = {
  hubspot: ['company_lookup', 'person_lookup', 'people_search', 'company_search'],
  salesforce: ['company_lookup', 'person_lookup', 'people_search', 'company_search'],
  hootsuite: ['social_profile', 'social_posts', 'social_search'],
  'search-console': ['domain_seo', 'keyword_research'],
  'google-analytics': ['ai_visibility'],
  shopify: ['store_catalog', 'product_lookup'],
  'google-business': ['place_reviews'],
};

/** Lookups a provider's account can answer instead. */
export const lookupsAnsweredBy = (provider: string): string[] => [...(ANSWERED_BY[provider] ?? [])];

/** P13's "Can answer lookups instead": each lookup with its title and category. */
export const answerableLookups = (provider: string): Array<{ lookup: string; title: string; category: string }> =>
  lookupsAnsweredBy(provider).map((lookup) => ({ lookup, ...(LOOKUPS[lookup] ?? { title: lookup, category: 'search_seo' }) }));

// --- how people connect ----------------------------------------------------------------------------

export type ConnectMode = 'shared' | 'each_person';
export type SignIn = 'provider' | 'key' | 'form' | 'install';

/**
 * P13's "How people connect": app accounts take a shared account or each person's own; GitHub and
 * databases are one for the workspace. How they sign in follows the first way the catalog lists.
 */
export function connectWays(entry: { kind: 'account' | 'github' | 'database'; authMethods: readonly string[] }): { modes: ConnectMode[]; signIn: SignIn } {
  if (entry.kind === 'github') return { modes: ['shared'], signIn: 'install' };
  if (entry.kind === 'database') return { modes: ['shared'], signIn: 'form' };
  const method = entry.authMethods[0];
  return { modes: ['shared', 'each_person'], signIn: method === 'api_key' ? 'key' : method === 'credentials' ? 'form' : 'provider' };
}

// --- what agents can do (P13) ----------------------------------------------------------------------

export type DefaultRule = 'allowed' | 'ask' | 'off';

export interface ApiItem {
  api: string;
  title: string;
  rule: DefaultRule;
  /** The rules its ability takes (`spend` never runs on its own): what the workspace policy's menus offer. */
  takes?: readonly string[];
}

export interface ApiGroup {
  total: number;
  /** The most common rule of the group: its heading's "run on their own" or "ask a person first". */
  rule: DefaultRule;
  items: ApiItem[];
}

/** How many of a group the page gets before `?apis=all`. */
export const API_ITEMS = 20;

/** The rule most of the items have; ties go to the stricter. */
export function commonRule(items: readonly ApiItem[], fallback: DefaultRule): DefaultRule {
  if (!items.length) return fallback;
  const counts: Record<DefaultRule, number> = { allowed: 0, ask: 0, off: 0 };
  for (const item of items) counts[item.rule] += 1;
  return (['off', 'ask', 'allowed'] as const).reduce((best, rule) => (counts[rule] > counts[best] ? rule : best), 'off' as DefaultRule);
}

/** Reads and changes, each its first API_ITEMS items unless `all`. */
export function apiGroups(items: ReadonlyArray<ApiItem & { writes: boolean }>, all: boolean): { reads: ApiGroup; changes: ApiGroup } {
  const group = (list: ReadonlyArray<ApiItem & { writes: boolean }>, fallback: DefaultRule): ApiGroup => {
    const plain = list.map(({ api, title, rule, takes }) => ({ api, title, rule, ...(takes ? { takes } : {}) }));
    return { total: plain.length, rule: commonRule(plain, fallback), items: all ? plain : plain.slice(0, API_ITEMS) };
  };
  return { reads: group(items.filter((item) => !item.writes), 'allowed'), changes: group(items.filter((item) => item.writes), 'ask') };
}

/** `list_pull_requests` → "List pull requests". */
export const toolTitle = (tool: string): string => {
  const words = tool.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** GitHub's and a database's tools as P13 lists them; their rules follow the tool rules' defaults. */
export function builtInApis(kind: 'github' | 'database'): Array<ApiItem & { writes: boolean }> {
  if (kind === 'database') return DATABASE_READ_TOOLS.map((tool) => ({ api: tool, title: toolTitle(tool), rule: 'allowed' as const, writes: false }));
  return [
    ...GITHUB_READ_TOOLS.map((tool) => ({ api: tool, title: toolTitle(tool), rule: 'allowed' as const, writes: false })),
    ...GITHUB_CHANGE_TOOLS.map((tool) => ({ api: tool, title: toolTitle(tool), rule: 'ask' as const, writes: true })),
  ];
}

// --- Popular (P12) ----------------------------------------------------------------------------------

/** The most providers "Popular in <workspace>" shows. */
export const POPULAR_MAX = 6;

/**
 * Popular in the workspace: providers with a plugin connected or an open request, by plugin calls
 * in the last 30 days, then by open requests, then by name.
 */
export function popularProviders(rows: ReadonlyArray<{ provider: string; name: string; connected: number; openRequests: number; calls30d: number }>): string[] {
  return rows
    .filter((row) => row.connected > 0 || row.openRequests > 0)
    .sort((a, b) => b.calls30d - a.calls30d || b.openRequests - a.openRequests || b.connected - a.connected || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
    .slice(0, POPULAR_MAX)
    .map((row) => row.provider);
}

// --- the Connected tab (P15) ---------------------------------------------------------------------------

export type ConnectedStatus = 'connected' | 'needs_attention' | 'unused';

/**
 * Whether a plugin counts as connected on Discover (its Connected tab, the catalog's counts, an
 * app's Connected state): a disconnected account doesn't, as the umbrella list's "Disconnected"
 * rows say; one that needs reconnecting still does, with its own state.
 */
export function countsAsConnected(plugin: { status: string }): boolean {
  return plugin.status !== 'disconnected';
}

/** Days without a call before a connected app counts as unused. */
export const UNUSED_DAYS = 30;

/**
 * A Connected row's status: anything that needs a reconnect first; then no calls in 30 days, for
 * something connected at least that long (`lastCallAt` null: never called); else connected.
 */
export function connectedStatus(input: { needsReconnect: boolean; lastCallAt: Date | null; connectedAt: Date | null; tracksCalls: boolean }, now = new Date()): ConnectedStatus {
  if (input.needsReconnect) return 'needs_attention';
  if (!input.tracksCalls) return 'connected';
  const cutoff = now.getTime() - UNUSED_DAYS * 86_400_000;
  const old = !input.connectedAt || input.connectedAt.getTime() <= cutoff;
  const quiet = !input.lastCallAt || input.lastCallAt.getTime() <= cutoff;
  return old && quiet ? 'unused' : 'connected';
}
