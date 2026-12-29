import { authorDevice } from "@/lib/storage/authors";
import type { Version } from "@/lib/storage/types";

/*
 * A file's saves as the changes a person thinks of: everything one of them typed in one go, or all an
 * agent did to the file in one run. The same lines as History has.
 */

/** Longer than this between two saves of one person, and they are two changes. */
const PAUSE_MS = 30 * 60_000;

const dayOf = (iso: string) => new Date(iso).toDateString();

/** The save after `older` still belongs to the same change. */
function goesOn(older: Version, newer: Version): boolean {
  // Putting an older version back is a change by itself.
  if (older.restoredFrom || newer.restoredFrom) return false;
  const [was, is] = [older.createdBy, newer.createdBy];
  const isSameHand =
    was.userId === is.userId && (was.agent?.id ?? null) === (is.agent?.id ?? null) && (was.runId ?? null) === (is.runId ?? null) && authorDevice(was) === authorDevice(is);
  if (!isSameHand || dayOf(older.createdAt) !== dayOf(newer.createdAt)) return false;
  // An agent can think for longer than that between two saves.
  return Boolean(is.runId) || Date.parse(newer.createdAt) - Date.parse(older.createdAt) <= PAUSE_MS;
}

/** A file's versions, change by change, the newest first, and so are the saves in each. */
export function groupVersions(versions: readonly Version[]): Version[][] {
  const groups: Version[][] = [];
  for (const version of [...versions].sort((a, b) => b.version - a.version)) {
    const group = groups[groups.length - 1];
    if (group && goesOn(version, group[group.length - 1]!)) group.push(version);
    else groups.push([version]);
  }
  return groups;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** When a version was made, in a few letters: "Now", "12 min ago", "3 h ago", "Fri", "Nov 3". */
export function versionTime(createdAt: string, now: Date = new Date()): string {
  const date = new Date(createdAt);
  const elapsed = now.getTime() - date.getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) {
    if (elapsed < 60_000) return "Now";
    if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} min ago`;
    return `${Math.floor(elapsed / 3_600_000)} h ago`;
  }
  if (days < 7) return WEEKDAY.format(date);
  return date.getFullYear() === now.getFullYear() ? MONTH_DAY.format(date) : MONTH_DAY_YEAR.format(date);
}
