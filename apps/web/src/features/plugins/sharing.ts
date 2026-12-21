import { firstName } from "@/features/chats/format";
import { pathLabel, teamList } from "./format";
import type { Account, OwnerChangePreview, OwnerChoice } from "./types";

/*
 * Sharing an account (P20; contracts/plugins.md, "Sharing an account"): "Shared with the team" ↔
 * "Only me" in the account strip, and the confirm's list of what stops.
 */

export interface SharingState {
  current: OwnerChoice;
  /** The caller may make it shared with the team: owners and admins, for their own account. */
  canShare: boolean;
  /** The caller may make it their own: who connected it, or an owner or admin. */
  canKeep: boolean;
}

/**
 * What the picker offers the caller, or null when it isn't shown: someone else's own account
 * (never taken), or a shared one a member can't take.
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

/** A line of the confirm: plain parts, and the routines' names in the muted color. */
export type ChangeLine = Array<{ text: string; muted?: boolean }>;

/** P20's list: teams that lose it, routines that pause, cards canceled, lookups that go back. Empty when nothing stops. */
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
