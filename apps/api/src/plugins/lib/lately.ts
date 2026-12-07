// Lately (contracts/plugins.md, "Activity"): what agents and people read and changed through each
// plugin, as items from three places (an account's actions, the runs that read a database, the
// conversation branches pushed to GitHub), with each plugin's last seven days. Framework-free.

export type LatelyKind = 'account' | 'github' | 'database';

export type LatelyOutcome = 'running' | 'ran' | 'allowed' | 'waiting' | 'denied' | 'expired' | 'failed' | 'canceled' | 'refused';

export type LatelyWhere =
  | { kind: 'chat'; chatId: string }
  | { kind: 'task'; taskId: string; title: string | null }
  | { kind: 'routine'; routineId: string; name: string };

export interface LatelyItem {
  id: string;
  plugin: { id: string; kind: LatelyKind; provider: string; name: string };
  summary: string;
  effect: 'read' | 'change';
  ability: { id: string; label: string } | null;
  outcome: LatelyOutcome;
  /** Its run is still going: the halftone sea on its row. */
  live: boolean;
  agent: { id: string; name: string } | null;
  person: { userId: string; name: string } | null;
  where: LatelyWhere | null;
  decidedBy: { userId: string; name: string } | null;
  waitingFor: { userId: string; name: string } | null;
  runId: string | null;
  approvalId: string | null;
  items: number;
  at: string;
}

export interface PluginLately {
  id: string;
  kind: LatelyKind;
  /** Items on each of the last seven days (UTC), oldest first, today last. */
  days: number[];
  total: number;
  live: boolean;
  latest: LatelyItem | null;
}

export const LATELY_DAYS = 7;
export const LATELY_LIMIT = 20;
export const LATELY_MAX = 100;

const DAY = 86_400_000;

/** The start of `now`'s UTC day, less `back` days. */
export function utcDayStart(now: Date, back = 0): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - back * DAY);
}

/** How many of `times` fall on each of the last seven UTC days, oldest first, today last. */
export function dayCounts(times: Iterable<Date>, now: Date): number[] {
  const days = Array.from({ length: LATELY_DAYS }, () => 0);
  const first = utcDayStart(now, LATELY_DAYS - 1).getTime();
  const end = utcDayStart(now, -1).getTime();
  for (const time of times) {
    const at = time.getTime();
    if (at < first || at >= end) continue;
    days[Math.floor((at - first) / DAY)]! += 1;
  }
  return days;
}

/** A page of items from several places: newest first, at most `limit`, and the `before` of the next. */
export function pageOf(items: readonly LatelyItem[], limit: number): { items: LatelyItem[]; next: string | null } {
  const sorted = [...items].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  const page = sorted.slice(0, limit);
  return { items: page, next: sorted.length > limit ? page[page.length - 1]!.at : null };
}

/** A conversation's branch, as the Lately query reads it. */
export interface BranchFacts {
  branch: string;
  repo: string;
  pushedAt: Date | null;
  prNumber: number | null;
  prTitle: string | null;
  mergedAt: Date | null;
}

/**
 * A branch's item, at its latest step: "Merged pull request #12" at its merge, else "Pushed to pull
 * request #12: Fix the login" or "Pushed otterflo/sup-41 to acme/app" at its push. Null for a
 * branch never pushed.
 */
export function branchStep(branch: BranchFacts): { summary: string; at: Date } | null {
  if (branch.mergedAt && branch.prNumber !== null) return { summary: `Merged pull request #${branch.prNumber}`, at: branch.mergedAt };
  if (!branch.pushedAt) return null;
  if (branch.prNumber !== null) {
    const title = branch.prTitle?.trim();
    return { summary: `Pushed to pull request #${branch.prNumber}${title ? `: ${title}` : ''}`, at: branch.pushedAt };
  }
  return { summary: `Pushed ${branch.branch} to ${branch.repo}`, at: branch.pushedAt };
}
