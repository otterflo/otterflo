import type { Team } from "@/lib/api/types";
import { firstName } from "@/features/chats/format";
import { pathLabel, teamList } from "./format";
import type { Account, OwnerChangePreview, OwnerChoice, UsedByEntry } from "./types";

/*
 * Who can use an account (contracts/plugins.md, "Sharing an account"): the words on its button, who may
 * change that, and what stops when a shared one becomes somebody's own.
 */

export interface UsedByWords {
  /** "Used by everyone", "Used by Sales", "Only you". */
  text: string;
  /** The same as the value of a field: "Everyone", "Sales". */
  short: string;
  /** What its icon says. `team` is one team folder, whose own icon it gets. */
  who: "everyone" | "team" | "teams" | "own" | "nobody";
  teamId: string | null;
}

/** Everyone in the workspace: General, whole, which every member is in, or every team folder there is. */
export function isForEveryone(usedBy: readonly Pick<UsedByEntry, "teamId" | "folder">[], teams: readonly Pick<Team, "id" | "isGeneral">[]): boolean {
  const whole = new Set(usedBy.filter((entry) => !entry.folder).map((entry) => entry.teamId));
  return teams.some((team) => team.isGeneral && whole.has(team.id)) || (teams.length > 0 && teams.every((team) => whole.has(team.id)));
}

/** Who can use what the team folders and folders in `usedBy` can. */
export function teamWords(usedBy: readonly UsedByEntry[], teams: readonly Pick<Team, "id" | "isGeneral">[]): UsedByWords {
  if (usedBy.length === 0) return { text: "Nobody can use it yet", short: "Nobody", who: "nobody", teamId: null };
  if (isForEveryone(usedBy, teams)) return { text: "Used by everyone", short: "Everyone", who: "everyone", teamId: null };
  const ids = new Set(usedBy.map((entry) => entry.teamId));
  if (ids.size > 1) return { text: `Used by ${ids.size} team folders`, short: `${ids.size} team folders`, who: "teams", teamId: null };
  const { teamId, name } = usedBy[0]!;
  const folders = usedBy.some((entry) => !entry.folder) ? [] : usedBy;
  const where = folders.length > 1 ? `${folders.length} folders in ${name}` : folders[0]?.folder ? pathLabel(folders[0].folder) : name;
  return { text: `Used by ${where}`, short: where, who: "team", teamId };
}

export function usedByWords(account: Pick<Account, "owner" | "usedBy">, teams: readonly Pick<Team, "id" | "isGeneral">[], viewerId: string): UsedByWords {
  const { owner, usedBy } = account;
  if (owner.kind === "workspace") return teamWords(usedBy ?? [], teams);
  const only = owner.userId === viewerId ? "Only you" : `Only ${firstName(owner.name)}`;
  return { text: only, short: only, who: "own", teamId: null };
}

export interface SharingState {
  current: OwnerChoice;
  /** The caller may make it shared with the team: owners and admins, for their own account. */
  canShare: boolean;
  /** The caller may make it their own: who connected it, or an owner or admin. */
  canKeep: boolean;
}

/**
 * Whether the caller can move an account between the team and themselves. Null when they can't: someone
 * else's own is never taken, and a member takes back only a shared one they connected.
 */
export function sharingState(account: Pick<Account, "owner" | "createdBy" | "status">, viewer: { userId: string; role: "owner" | "admin" | "member" }): SharingState | null {
  if (account.status === "disconnected") return null;
  const manager = viewer.role !== "member";
  if (account.owner.kind === "person") {
    if (account.owner.userId !== viewer.userId) return null;
    return { current: "me", canShare: manager, canKeep: true };
  }
  const canKeep = manager || account.createdBy?.userId === viewer.userId;
  if (!canKeep) return null;
  return { current: "workspace", canShare: true, canKeep };
}

/** A line of what stops: plain parts, and the routines' names, which are quiet. */
export type ChangeLine = Array<{ text: string; muted?: boolean }>;

/** What stops: teams that lose it, routines that pause, approvals canceled, lookups that go back. Empty when nothing does. */
export function ownerChangeLines(preview: OwnerChangePreview): ChangeLine[] {
  const lines: ChangeLine[] = [];
  if (preview.teamsLosing.length) {
    const names = preview.teamsLosing.map((entry) => (entry.folder ? pathLabel(entry.folder) : entry.name));
    lines.push([{ text: `${teamList(names)} ${new Set(names).size === 1 ? "loses" : "lose"} it` }]);
  }
  if (preview.routines.length) {
    const one = preview.routines.length === 1;
    const line: ChangeLine = [{ text: `${one ? "1 routine pauses" : `${preview.routines.length} routines pause`}: ` }];
    preview.routines.slice(0, 3).forEach((routine, index) => {
      if (index) line.push({ text: ", " });
      line.push({ text: `${routine.name} (${firstName(routine.owner.name) || "someone"})`, muted: true });
    });
    if (preview.routines.length > 3) line.push({ text: ` and ${preview.routines.length - 3} more` });
    line.push({ text: one ? ". Its owner gets an Inbox item." : ". Their owners get an Inbox item." });
    lines.push(line);
  }
  if (preview.approvals) {
    lines.push([{ text: preview.approvals === 1 ? "1 approval waiting on it is canceled" : `${preview.approvals} approvals waiting on it are canceled` }]);
  }
  if (preview.lookups.length) {
    const titles = teamList(preview.lookups.map((lookup) => `“${lookup.title}”`));
    lines.push([{ text: preview.lookups.length === 1 ? `${titles} goes back to Otterflo's own lookup` : `${titles} go back to Otterflo's own lookups` }]);
  }
  return lines;
}
