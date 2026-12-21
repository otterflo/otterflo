/*
 * Sharing an account (contracts/plugins.md, "Sharing an account"; P20): who loses it when it moves
 * between "Shared with the team" and "Only me", and what their Inbox and cards say.
 */

/** Where an account moves: the workspace's ("Shared with the team") or the caller's own ("Only me"). */
export type SharingTarget = 'workspace' | 'me';

/** A person's reach, as far as sharing reads it: their role and their teams (General included). */
export interface SharingReach {
  role: 'owner' | 'admin' | 'member';
  teamIds: ReadonlySet<string>;
}

/** An access entry, as far as sharing reads it: its team, and whether that is General. */
export interface SharingEntry {
  teamId: string;
  isGeneral: boolean;
}

/** Who the account belongs to after the change, with its entries when it is the workspace's. */
export type SharingAfter = { kind: 'person'; userId: string } | { kind: 'workspace'; entries: readonly SharingEntry[] };

/**
 * Whether a person can still use the account after the change: its new person only (→ me), or
 * anyone one of its entries' teams holds (→ workspace; owners and admins count as in every team,
 * a folder entry counts for its team, as task runs in its folders use it).
 */
export function stillUses(reach: SharingReach | null, userId: string, after: SharingAfter): boolean {
  if (after.kind === 'person') return after.userId === userId;
  if (!reach) return false;
  if (reach.role !== 'member') return after.entries.length > 0;
  return after.entries.some((entry) => entry.isGeneral || reach.teamIds.has(entry.teamId));
}

/** The people (of `userIds`) who can't use the account after the change; people who left lose it too. */
export function peopleWhoLose(userIds: readonly string[], reachOf: (userId: string) => SharingReach | null, after: SharingAfter): string[] {
  return userIds.filter((userId) => !stillUses(reachOf(userId), userId, after));
}

/** A person's first name, for "only for Sam" (the whole name when it has one word). */
export function firstNameOf(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  return trimmed.split(/\s+/)[0] || 'its new owner';
}

/** What a paused routine's Inbox item and a canceled card say. */
export function ownerChangeMessages(accountName: string, to: SharingTarget, firstName: string | null): { routine: string; approval: string } {
  if (to === 'me') {
    const who = firstName ?? 'one person';
    return {
      routine: `Paused: ${accountName} is now only for ${who}. Change the routine, or ask ${who} to share it again.`,
      approval: `${accountName} is now only for ${who}, so this no longer applies.`,
    };
  }
  return {
    routine: `Paused: ${accountName} is now shared with team folders you aren't in. Change the routine, or ask an owner or admin to add your team.`,
    approval: `${accountName} is now shared with team folders this run's person isn't in, so this no longer applies.`,
  };
}
