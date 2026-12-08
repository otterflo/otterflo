// Teamspace plugins (contracts/plugins.md, "Teamspace plugins"): how a team uses each provider,
// `shared` (a workspace account its `usedBy` gives the team) or `each_person` (every member's own),
// and the words agents and people get about it. Framework-free.

export const TEAM_PLUGIN_MODES = ['shared', 'each_person'] as const;
export type TeamPluginMode = (typeof TEAM_PLUGIN_MODES)[number];

/** Whose own account a task run's set may hold beyond a one-person team's: its person's, of these providers. */
export interface EachPerson {
  /** The run's person. */
  personId: string;
  /** The providers the task's team uses `each_person`. */
  providers: ReadonlySet<string>;
}

/**
 * Whether a task run may use someone's own account because its team uses that provider
 * `each_person`: the account is its person's (never another member's), of such a provider.
 */
export function eachPersonAllows(account: { ownerKind: 'workspace' | 'person'; ownerUserId: string | null; provider: string }, rule: EachPerson | null): boolean {
  return !!rule && account.ownerKind === 'person' && account.ownerUserId === rule.personId && rule.providers.has(account.provider);
}

/** What agents are told when a team uses each person's own account of a provider and the run's person hasn't connected one. */
export function eachPersonMissingText(team: string, providerName: string, personName: string): string {
  return (
    `The ${team} team uses each person's own ${providerName}, and ${personName} hasn't connected theirs yet. ` +
    `Ask them to connect it in Plugins: one click, and only they see what you read.`
  );
}

/** The refusal when a team stopped using each person's own account during a run. */
export function eachPersonEndedText(team: string, providerName: string, handle: string): string {
  return (
    `${team} no longer uses each person's own ${providerName}, so this run can't use ${handle}. ` +
    `Use a workspace account the whole team can use, or do this from a chat instead.`
  );
}

/** One more sentence for a task run whose person has an own account its team doesn't use `each_person`. */
export function eachPersonHint(team: string | null, providerName: string): string {
  return team ? ` An owner or admin can set ${team} to use each person's own ${providerName} on the ${team} page.` : '';
}

/** A team's `each_person` provider, as a key: `<teamId>:<provider>`. */
export const eachPersonKey = (teamId: string, provider: string): string => `${teamId}:${provider}`;

/**
 * A workspace account's entries that still reach anyone: an entry for a team that uses the
 * account's provider `each_person` doesn't. Its members connect their own account, and one who
 * hasn't never falls back to the shared one (contracts/plugins.md, "Teamspace plugins"). The entry
 * stays, and works again if the team goes back to `shared`.
 */
export function liveEntries<T extends { teamId: string }>(entries: readonly T[], provider: string, eachPerson: ReadonlySet<string>): T[] {
  return eachPerson.size ? entries.filter((entry) => !eachPerson.has(eachPersonKey(entry.teamId, provider))) : [...entries];
}

/** How long "Not now" hides a nudge on a device (the web app's; contracts/plugins.md, "On screen"). */
export const NUDGE_SNOOZE_DAYS = 7;
