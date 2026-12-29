/**
 * Words and numbers for the desktop pages: sizes, dates, sync states and what Claude Code runs.
 * Framework-free.
 */
import { clockTime } from "@/lib/time";
import type { ClaudeCodeStatus, DesktopDrive, DesktopOs, DriveSyncStatus, OpenApp, SyncState } from "./bridge";
import { isWindowsPath } from "./platform";

/** 1.4 GB, 640 MB, 12 MB, 4 KB, 0 KB: one decimal under 10, in powers of 1000 as Finder counts. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const shown = value < 10 && unit > 0 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value));
  return `${shown} ${units[unit]}`;
}

/** "Nov 25", from an RFC 3339 date, in the computer's time zone. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "9:41 AM", the time of day. */
export const timeOfDay = (iso: string): string => clockTime(iso);

/** "3 changes", "1 change", "new file". */
export function changesLabel(changes: number, newFile: boolean): string {
  if (newFile && changes <= 1) return "new file";
  return `${changes} ${changes === 1 ? "change" : "changes"}`;
}

export const OPEN_APPS: readonly { id: OpenApp; label: string; note?: string }[] = [
  { id: "terminal", label: "Terminal" },
  { id: "iterm", label: "iTerm" },
  { id: "vscode", label: "VS Code", note: "its terminal" },
  { id: "cursor", label: "Cursor", note: "its terminal" },
];

/** The apps Open in Claude Code offers on this computer: iTerm is the Mac's only. */
export function openApps(os: DesktopOs): readonly { id: OpenApp; label: string; note?: string }[] {
  return os === "macos" ? OPEN_APPS : OPEN_APPS.filter((app) => app.id !== "iterm");
}

/** A path quoted for the shell the way the app does: `'…'`, with `'` as `'\''`. */
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./~@%+=:,-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * "cd ~/Otterflo/Acme && claude": what Terminal and iTerm run in the drive (D13). A Windows path
 * is PowerShell's: `cd "C:\Users\alex\Otterflo\acme"; claude`.
 */
export function claudeCommand(displayPath: string): string {
  if (isWindowsPath(displayPath)) return `cd "${displayPath.replace(/"/g, '`"')}"; claude`;
  // `~/` stays unquoted so the shell expands it; the rest is quoted when it needs to be.
  const home = displayPath.startsWith("~/") ? "~/" : "";
  const rest = home ? displayPath.slice(2) : displayPath;
  return `cd ${home}${shellQuote(rest)} && claude`;
}

/** `otterflo-<slug>`, the MCP server's name in Claude Code, as the app makes it. */
export function serverName(slug: string): string {
  const clean = slug
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/^-+|-+$/g, "");
  return clean ? `otterflo-${clean}` : "otterflo";
}

/** "Version 2.1.323", or nothing when Claude Code didn't say. */
export function versionLabel(status: Pick<ClaudeCodeStatus, "version">): string | null {
  return status.version ? `Version ${status.version}` : null;
}

/** The sync line of a drive: "all files synced", "syncing 3 files", "paused", "offline", "1 conflict". */
export function syncLine(status: DriveSyncStatus | undefined): { text: string; tone: "ok" | "busy" | "warn" | "muted" } {
  if (!status) return { text: "not synced yet", tone: "muted" };
  if (status.conflicts.length > 0) {
    const count = status.conflicts.length;
    return { text: `${count} ${count === 1 ? "conflict" : "conflicts"}`, tone: "warn" };
  }
  const by: Record<SyncState, { text: string; tone: "ok" | "busy" | "warn" | "muted" }> = {
    synced: { text: "all files synced", tone: "ok" },
    syncing: { text: status.pending > 0 ? `syncing ${status.pending} ${status.pending === 1 ? "file" : "files"}` : "syncing", tone: "busy" },
    paused: { text: "paused", tone: "muted" },
    offline: { text: "offline, waiting to sync", tone: "muted" },
    error: { text: "can't sync", tone: "warn" },
  };
  return by[status.state];
}

/** The same as a tag. A conflict waits for the person; "Can't sync" went wrong. */
export function syncTag(status: DriveSyncStatus | undefined): { text: string; tone: "green" | "blue" | "gray" | "amber" | "red" } {
  const { text, tone } = syncLine(status);
  const tones = { ok: "green", busy: "blue", muted: "gray", warn: status?.conflicts.length ? "amber" : "red" } as const;
  return { text: text.charAt(0).toUpperCase() + text.slice(1), tone: tones[tone] };
}

/** The drives of one account, in its workspaces' order, for D17. */
export function drivesByAccount(drives: readonly DesktopDrive[]): { userId: string; email: string; drives: DesktopDrive[] }[] {
  const groups: { userId: string; email: string; drives: DesktopDrive[] }[] = [];
  for (const drive of drives) {
    let group = groups.find((item) => item.userId === drive.userId);
    if (!group) {
      group = { userId: drive.userId, email: drive.email, drives: [] };
      groups.push(group);
    }
    group.drives.push(drive);
  }
  return groups;
}

/** The space bar of D17: each drive's share of what's on this computer. */
export function spaceShares(drives: readonly DesktopDrive[]): { onThisMac: number; total: number; parts: { drive: DesktopDrive; bytes: number }[] } {
  const on = drives.filter((drive) => drive.on);
  const parts = on.map((drive) => ({ drive, bytes: drive.onThisMac ?? 0 })).filter((part) => part.bytes > 0);
  const onThisMac = parts.reduce((sum, part) => sum + part.bytes, 0);
  const total = on.reduce((sum, drive) => sum + (drive.total ?? drive.onThisMac ?? 0), 0);
  return { onThisMac, total: Math.max(total, onThisMac), parts };
}

/** The drive once `path`, itself or one of its folders, is kept on this computer or not. */
export function keptAfter(drive: DesktopDrive, path: string, keep: boolean): DesktopDrive {
  if (path === drive.path) return { ...drive, keepOnThisMac: keep };
  const others = drive.kept.filter((kept) => kept !== path);
  return { ...drive, kept: keep ? [...others, path] : others };
}

/** The current workspace's drive for the active account, if it is one. */
export function driveFor(drives: readonly DesktopDrive[] | undefined, workspaceId: string, userId: string): DesktopDrive | undefined {
  return drives?.find((drive) => drive.workspace.id === workspaceId && drive.userId === userId);
}
