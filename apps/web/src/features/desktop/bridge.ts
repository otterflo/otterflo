/**
 * The desktop app's bridge, `window.otterfloDesktop` (contracts/desktop.md, "The bridge"). The
 * Otterflo app for macOS defines it in pages from its configured address; in a browser it is
 * missing, and the desktop-only pages and menus never show.
 */
import type { WorkspaceRole } from "@/lib/api/types";

export interface DesktopWorkspace {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  logo?: string | null;
  color?: string | null;
}

export interface DesktopAccount {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  /** The account the windows act as. */
  active: boolean;
  /** The session ended: the person signs in again. */
  needsSignIn: boolean;
  workspaces: DesktopWorkspace[];
}

export interface DesktopDrive {
  /** `<userId>.<workspaceId>`: the File Provider domain. */
  id: string;
  userId: string;
  email: string;
  workspace: DesktopWorkspace;
  /** The name in Finder, with the email when two signed-in accounts share a workspace name. */
  name: string;
  /** A drive on this Mac. */
  on: boolean;
  /** `/Users/priya/Otterflo/Fernway Software`. */
  path: string | null;
  /** `~/Otterflo/Fernway Software`. */
  displayPath: string | null;
  keepOnThisMac: boolean;
  /** Folders kept on this Mac inside it. */
  kept: string[];
  /** Bytes downloaded here. */
  onThisMac: number | null;
  /** Bytes in the drive, downloaded or not. */
  total: number | null;
  claudeCode: { server: string; connectedAt: string } | null;
}

export type OpenApp = "terminal" | "iterm" | "vscode" | "cursor";

export interface ClaudeCodeStatus {
  installed: boolean;
  version: string | null;
  path: string | null;
  /** The hook that labels Claude Code's edits is in its settings. */
  labelsEdits: boolean;
  openWith: OpenApp;
  /** Drive ids connected to Claude Code. */
  connected: string[];
  /** This Mac's name: keys are "Claude Code on <device>". */
  device: string;
}

export interface SyncConflict {
  /** Inside the drive: `/Sales/pricing-faq.md`. */
  path: string;
  /** This Mac's version, saved beside it: `/Sales/pricing-faq (Priya's Mac).md`. */
  copy: string;
  at: string | null;
}

export interface ClaudeCodeFileEdits {
  /** Inside the drive: `/Marketing/launch-plan.md`. */
  path: string;
  changes: number;
  lastAt: string;
  newFile: boolean;
}

export type SyncState = "synced" | "syncing" | "paused" | "offline" | "error";

export interface DriveSyncStatus {
  driveId: string;
  state: SyncState;
  pending: number;
  conflicts: SyncConflict[];
  spaceUsed: number | null;
  /** Today's edits by Claude Code on this Mac (D14). */
  claudeCodeEdits: ClaudeCodeFileEdits[];
}

/** Which account's workspace, when two signed-in accounts share one. */
export interface AccountOption {
  userId?: string;
}

export interface OtterfloDesktop {
  accounts(): Promise<DesktopAccount[]>;
  activeAccount(): Promise<DesktopAccount | null>;
  switchAccount(userId: string): Promise<void>;
  /** Opens the browser to sign in; resolves with the account, or null when it was cancelled. */
  addAccount(): Promise<DesktopAccount | null>;
  signOut(userId: string): Promise<void>;
  /** `Bearer …` for the active account, or null with no one signed in. */
  authHeader(): Promise<string | null>;
  drives(): Promise<DesktopDrive[]>;
  setDrive(workspaceId: string, on: boolean, options?: AccountOption): Promise<void>;
  keepOnThisMac(path: string, on: boolean): Promise<void>;
  revealInFinder(path: string): Promise<void>;
  claudeCode(options?: { checkAgain?: boolean }): Promise<ClaudeCodeStatus>;
  /** `labelEdits`: also add the hook that labels Claude Code's edits (the person said yes). */
  connect(workspaceId: string, options?: AccountOption & { labelEdits?: boolean }): Promise<void>;
  disconnect(workspaceId: string, options?: AccountOption): Promise<void>;
  /** `app` left out: the one used last. */
  openIn(workspaceId: string, app?: OpenApp | null, options?: AccountOption): Promise<void>;
  syncStatus(): Promise<DriveSyncStatus[]>;
  pauseSync(on: boolean): Promise<void>;
}

/** The menu bar extra's own actions (not part of the bridge). */
export interface OtterfloDesktopShell {
  openWindow(page?: DesktopPage | null): Promise<void>;
  hideMenuBar(): Promise<void>;
  /** Fits the menu bar extra's window to its panel. */
  resize(height: number): Promise<void>;
  quit(): Promise<void>;
}

/** Pages the app can ask the workbench window to show. */
export type DesktopPage = "this-mac" | "drives" | "claude-code" | "changes" | "conflict";

/** What the app says changed (`otterflo-desktop` events on window). */
export type DesktopChange =
  | { what: "accounts"; active: string | null }
  | { what: "drives" }
  | { what: "claude-code" }
  | { what: "sync" }
  | { what: "navigate"; page: DesktopPage };

export const DESKTOP_EVENT = "otterflo-desktop";

declare global {
  interface Window {
    otterfloDesktop?: OtterfloDesktop;
    otterfloDesktopShell?: OtterfloDesktopShell;
  }
}

const METHODS: readonly (keyof OtterfloDesktop)[] = [
  "accounts",
  "activeAccount",
  "switchAccount",
  "addAccount",
  "signOut",
  "authHeader",
  "drives",
  "setDrive",
  "keepOnThisMac",
  "revealInFinder",
  "claudeCode",
  "connect",
  "disconnect",
  "openIn",
  "syncStatus",
  "pauseSync",
];

/** Whether a value is the bridge: an object with every method. Anything less is ignored. */
export function isDesktopBridge(value: unknown): value is OtterfloDesktop {
  if (!value || typeof value !== "object") return false;
  return METHODS.every((method) => typeof (value as Record<string, unknown>)[method] === "function");
}

/** The bridge, or null in a browser. */
export function desktopBridge(win: { otterfloDesktop?: unknown } | undefined = globalThis.window): OtterfloDesktop | null {
  const value = win?.otterfloDesktop;
  return isDesktopBridge(value) ? value : null;
}

/** Whether this page runs in the Otterflo app. Never changes while the page lives. */
export function isDesktop(): boolean {
  return desktopBridge() !== null;
}

export function desktopShell(): OtterfloDesktopShell | null {
  const value = globalThis.window?.otterfloDesktopShell;
  return value && typeof value.openWindow === "function" ? value : null;
}

/** A change event's detail, checked; null for anything else. */
export function readChange(detail: unknown): DesktopChange | null {
  if (!detail || typeof detail !== "object") return null;
  const what = (detail as { what?: unknown }).what;
  switch (what) {
    case "accounts": {
      const active = (detail as { active?: unknown }).active;
      return { what, active: typeof active === "string" ? active : null };
    }
    case "drives":
    case "claude-code":
    case "sync":
      return { what };
    case "navigate": {
      const page = (detail as { page?: unknown }).page;
      return typeof page === "string" && DESKTOP_PAGES.has(page as DesktopPage) ? { what, page: page as DesktopPage } : null;
    }
    default:
      return null;
  }
}

const DESKTOP_PAGES = new Set<DesktopPage>(["this-mac", "drives", "claude-code", "changes", "conflict"]);

/** Calls `listener` with each change the app announces. Returns the unsubscribe. */
export function onDesktopChange(listener: (change: DesktopChange) => void, target: EventTarget = window): () => void {
  const handler = (event: Event) => {
    const change = readChange((event as CustomEvent).detail);
    if (change) listener(change);
  };
  target.addEventListener(DESKTOP_EVENT, handler);
  return () => target.removeEventListener(DESKTOP_EVENT, handler);
}

/** The bridge's refusal reason (`signed_out`, `not_a_drive`, `claude_not_found`, …). */
export function bridgeErrorCode(error: unknown): string | null {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : null;
}

export function bridgeErrorMessage(error: unknown, fallback = "Something went wrong. Try again."): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
