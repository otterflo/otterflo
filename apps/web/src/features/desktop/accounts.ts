/**
 * The account menu with several accounts (D11): every signed-in account's workspaces in one
 * list, ⌃1–⌃9 across all of them, and what switching or signing out does. Framework-free.
 */
import { at, pathIn } from "@/lib/links";
import type { DesktopAccount, DesktopWorkspace } from "./bridge";

export interface MenuRow {
  account: DesktopAccount;
  workspace: DesktopWorkspace;
  /** The workspace this window shows. */
  current: boolean;
  /** 0-based for ⌃1–⌃9, in menu order across accounts; null past the ninth. */
  shortcut: number | null;
}

export interface MenuGroup {
  account: DesktopAccount;
  rows: MenuRow[];
}

/**
 * The menu's groups: accounts in the order they were added, each with its workspaces. The active
 * account's workspace in the URL is the current row.
 */
export function menuGroups(accounts: readonly DesktopAccount[], currentWorkspaceId: string | null): MenuGroup[] {
  let index = 0;
  return accounts.map((account) => ({
    account,
    rows: account.workspaces.map((workspace) => {
      const shortcut = index < 9 ? index : null;
      index += 1;
      return { account, workspace, current: account.active && workspace.id === currentWorkspaceId, shortcut };
    }),
  }));
}

/** The row ⌃N opens (0-based), or undefined. */
export function rowForShortcut(groups: readonly MenuGroup[], index: number): MenuRow | undefined {
  return groups.flatMap((group) => group.rows).find((row) => row.shortcut === index);
}

export interface SwitchPlan {
  /** Make this account active first; null when the workspace is the active account's. */
  switchTo: string | null;
  /** Where the window goes: the workspace's home. */
  path: string;
}

/** What opening a row does: the same window, the row's account active, at its workspace's home. */
export function switchPlan(accounts: readonly DesktopAccount[], row: Pick<MenuRow, "account" | "workspace">): SwitchPlan {
  const active = accounts.find((account) => account.active)?.userId ?? null;
  return {
    switchTo: row.account.userId === active ? null : row.account.userId,
    path: pathIn(row.workspace.slug, at.home()),
  };
}

/** "alex@kestrel.example stays signed in", "2 other accounts stay signed in", or null for the last one. */
export function staysSignedIn(accounts: readonly DesktopAccount[], signingOut: string): string | null {
  const others = accounts.filter((account) => account.userId !== signingOut);
  if (others.length === 0) return null;
  if (others.length === 1) return `${others[0]!.email} stays signed in`;
  return `${others.length} other accounts stay signed in`;
}

/** Initials for an account's avatar: "Alex Morgan" → "AM", else the email's first letter. */
export function accountInitials(account: Pick<DesktopAccount, "name" | "email">): string {
  const words = account.name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]}${words[words.length - 1]![0]}`.toUpperCase();
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (account.email[0] ?? "?").toUpperCase();
}

/** Where the window goes after an account signs out: its next account's first workspace, or setup. */
export function afterSignOut(accounts: readonly DesktopAccount[], signedOut: string): string {
  const next = accounts.find((account) => account.userId !== signedOut && account.workspaces.length > 0);
  if (next) return pathIn(next.workspaces[0]!.slug, at.home());
  return accounts.some((account) => account.userId !== signedOut) ? "/" : "/desktop/setup";
}
