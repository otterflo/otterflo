import { authorDevice } from "@/lib/storage/authors";
import type { Version } from "@/lib/storage/types";
import { authorWithLead, type LeadAgent } from "@/features/swarms/activity";

/**
 * Version history grouped the way the drawer shows it (W05): by day ("Today", "This week",
 * "Earlier"), then runs of versions by the same person or agent, close together in time, as one
 * row ("Sam Taylor · 4 edits").
 */

export interface VersionGroup {
  /** The newest version in the group; also the row's key. */
  version: number;
  /** Newest first. */
  versions: Version[];
  author: string;
  agent: boolean;
  /** "created the file", "rewound to v3", "4 edits", or null for one edit. */
  summary: string | null;
  createdAt: string;
}

export interface VersionSection {
  label: string;
  groups: VersionGroup[];
}

/** Versions this close together, by the same author, make one row. */
export const GROUP_WINDOW_MS = 30 * 60_000;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function sectionLabel(createdAt: Date, now: Date): string {
  const days = Math.round((startOfDay(now) - startOfDay(createdAt)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days < 7) return "This week";
  return "Earlier";
}

/** A version's run's lead's agent (features/swarms/run-leads.ts), when another agent started its agent. */
export type LeadOf = (runId: string | null | undefined) => Pick<LeadAgent, "name"> | null;

const noLead: LeadOf = () => null;

/**
 * The same person, agent, device and lead: one label ("Claude Code on Alex's Mac", "OpenCode,
 * started by Claude Code for Alex"), so one row.
 */
function sameAuthor(a: Version, b: Version, leadOf: LeadOf): boolean {
  return (
    a.createdBy.userId === b.createdBy.userId &&
    (a.createdBy.agent?.id ?? null) === (b.createdBy.agent?.id ?? null) &&
    authorDevice(a.createdBy) === authorDevice(b.createdBy) &&
    (leadOf(a.createdBy.runId)?.name ?? null) === (leadOf(b.createdBy.runId)?.name ?? null)
  );
}

function summarize(versions: readonly Version[]): string | null {
  const oldest = versions[versions.length - 1]!;
  const newest = versions[0]!;
  if (oldest.version === 1) return "created the file";
  if (versions.length === 1 && newest.restoredFrom) return `rewound to v${newest.restoredFrom}`;
  return versions.length === 1 ? null : `${versions.length} edits`;
}

export function groupVersions(versions: readonly Version[], now: Date = new Date(), leadOf: LeadOf = noLead): VersionSection[] {
  const sorted = [...versions].sort((a, b) => b.version - a.version);
  const sections: VersionSection[] = [];
  let group: Version[] = [];
  let groupSection = "";

  const flush = () => {
    if (group.length === 0) return;
    const newest = group[0]!;
    const entry: VersionGroup = {
      version: newest.version,
      versions: group,
      author: authorWithLead(newest.createdBy, leadOf(newest.createdBy.runId)),
      agent: Boolean(newest.createdBy.agent),
      summary: summarize(group),
      createdAt: newest.createdAt,
    };
    const last = sections[sections.length - 1];
    if (last && last.label === groupSection) last.groups.push(entry);
    else sections.push({ label: groupSection, groups: [entry] });
    group = [];
  };

  for (const version of sorted) {
    const createdAt = new Date(version.createdAt);
    const section = sectionLabel(createdAt, now);
    const previous = group[group.length - 1];
    const joins =
      previous !== undefined &&
      section === groupSection &&
      sameAuthor(previous, version, leadOf) &&
      !previous.restoredFrom &&
      !version.restoredFrom &&
      Date.parse(previous.createdAt) - createdAt.getTime() <= GROUP_WINDOW_MS;
    if (!joins) {
      flush();
      groupSection = section;
    }
    group.push(version);
  }
  flush();
  return sections;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** When a version was made: "Now", "12 min ago", "3 h ago", "Fri", "Nov 3". */
export function versionTime(createdAt: string, now: Date = new Date()): string {
  const date = new Date(createdAt);
  const elapsed = now.getTime() - date.getTime();
  const section = sectionLabel(date, now);
  if (section === "Today") {
    if (elapsed < 60_000) return "Now";
    if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} min ago`;
    return `${Math.floor(elapsed / 3_600_000)} h ago`;
  }
  if (section === "This week") return WEEKDAY.format(date);
  return date.getFullYear() === now.getFullYear() ? MONTH_DAY.format(date) : MONTH_DAY_YEAR.format(date);
}
