/**
 * The menu bar extra's first line (D12): what sync is doing across every drive, and the first
 * conflict to resolve. Framework-free.
 */
import type { DesktopDrive, DriveSyncStatus } from "./bridge";

export interface MenuBarSummary {
  title: string;
  detail: string | null;
  /** The drive with a conflict to resolve first, if any. */
  conflict: { driveId: string; count: number } | null;
  /** Every drive's syncing is paused. */
  paused: boolean;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** `canDrive`: workspaces can be drives here (macOS); elsewhere they are folders, and the words say so. */
export function menuBarSummary(drives: readonly DesktopDrive[], sync: readonly DriveSyncStatus[], canDrive = true): MenuBarSummary {
  const unit = canDrive ? "drive" : "folder";
  const on = drives.filter((drive) => drive.on);
  const statuses = sync.filter((status) => on.some((drive) => drive.id === status.driveId));
  const conflicts = statuses.filter((status) => status.conflicts.length > 0);
  const total = conflicts.reduce((sum, status) => sum + status.conflicts.length, 0);
  const paused = statuses.length > 0 && statuses.every((status) => status.state === "paused");
  const pending = statuses.reduce((sum, status) => sum + status.pending, 0);
  const first = conflicts[0];
  const conflictDrive = first ? on.find((drive) => drive.id === first.driveId) : undefined;
  const detail = first
    ? conflicts.length === 1
      ? `${plural(total, "conflict", "conflicts")} in ${conflictDrive?.name ?? `a ${unit}`}`
      : `${plural(total, "conflict", "conflicts")} in ${conflicts.length} ${unit}s`
    : null;

  let title: string;
  if (on.length === 0) title = canDrive ? "No drives on this Mac" : "No folders on this computer";
  else if (paused) title = "Syncing paused";
  else if (pending > 0) title = `Syncing ${plural(pending, "file", "files")}`;
  else if (statuses.some((status) => status.state === "syncing")) title = "Syncing";
  else if (statuses.some((status) => status.state === "offline")) title = "Offline, waiting to sync";
  else if (statuses.some((status) => status.state === "error")) title = "Some files can’t sync";
  else title = "All files synced";

  return {
    title,
    detail: detail ?? (on.length === 0 ? "Turn workspaces on in Drives and settings." : null),
    conflict: first ? { driveId: first.driveId, count: first.conflicts.length } : null,
    paused,
  };
}
