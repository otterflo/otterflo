/**
 * The desktop app's bridge, `window.otterfloDesktop` (contracts/desktop.md, "The bridge"). The
 * Otterflo app for macOS, Windows and Linux defines it in pages from its configured address; in a
 * browser it is missing, and the desktop-only pages and menus never show.
 */
import type { KeepAwake } from "@/features/run-locations/types";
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
  /** On this computer, as a drive or a workspace folder. */
  on: boolean;
  /** How it is on this computer: a drive in Finder or a workspace folder (D18a). Older apps leave it out. */
  mode?: FolderMode | null;
  /** `/Users/alex/Otterflo/Acme Software`, or the workspace folder. */
  path: string | null;
  /** `~/Otterflo/Acme Software`. */
  displayPath: string | null;
  keepOnThisMac: boolean;
  /** Folders kept on this computer inside it. */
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
  /** This computer's name: keys are "Claude Code on <device>". */
  device: string;
}

export interface SyncConflict {
  /** Inside the drive: `/Sales/pricing-faq.md`. */
  path: string;
  /** This computer's version, saved beside it: `/Sales/pricing-faq (Alex's Mac).md`. */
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
  /** Today's edits by Claude Code on this computer (D14). */
  claudeCodeEdits: ClaudeCodeFileEdits[];
  /**
   * A drive's repos, as D18b's repo rows: each cloned outside the drive and linked in at its path
   * (contracts/desktop.md, "Repo folders on a drive"). Left out for a workspace folder, and by
   * apps from before drives had repos.
   */
  repos?: FolderRow[];
}

/** `syncStatus()`'s options. Apps from before drives had repos ignore them. */
export interface SyncStatusOptions {
  /** A drive's id: read its repos and check each one and its link now (the drive's page opened). */
  refreshRepos?: string;
}

/** Which account's workspace, when two signed-in accounts share one. */
export interface AccountOption {
  userId?: string;
}

/** How a workspace lives on this computer (contracts/desktop.md, "Two modes, one per workspace"). */
export type FolderMode = "drive" | "folder";

/** Whether a folder can be the workspace's, and if not, why in one sentence. */
export interface FolderCheck {
  ok: boolean;
  /** `folder_not_empty`, `folder_taken`, `folder_nested`, `folder_refused`, `folder_synced`, `folder_in_repo`. */
  code: string | null;
  message: string | null;
  /** `folder_synced` by another app (D23b): its short name and a short line. Older apps leave it out. */
  clash?: FolderClash | null;
}

/** Another sync app that would sync the folder a second time: "iCloud + Otterflo = synced twice". */
export interface FolderClash {
  /** `iCloud`, `Dropbox`, `Google Drive`, `OneDrive`, `Box`. */
  app: string;
  /** "Documents syncs to iCloud Drive. That can break git repos." */
  line: string;
}

/** A row of D18a's preview: team folders, and the way to each repo folder. */
export interface FolderPlanRow {
  name: string;
  path: string;
  /** 0 for a team folder. */
  depth: number;
  kind: "folder" | "repo";
  repo: { repo: string; defaultBranch: string } | null;
}

/** D18a: the folder to use, whether it can be, and what will be in it. */
export interface FolderPlan {
  path: string;
  displayPath: string;
  check: FolderCheck;
  /** The documents the person can open, in bytes. */
  size: number | null;
  tree: FolderPlanRow[];
  /** The drive is on: "Use this folder" replaces it. */
  drive: boolean;
  /** When the folder fails the check: the suggested one, when it passes (D23b's "Use ~/Code/acme instead"). */
  suggestion?: { path: string; displayPath: string } | null;
}

export type RepoState = "waiting" | "cloning" | "changes" | "behind" | "ahead" | "upToDate" | "blocked" | "failed";

/** A row of D18b: a team folder, a folder on the way to a repo, or a repo folder. */
export interface FolderRow {
  name: string;
  path: string;
  depth: number;
  kind: "team" | "folder" | "repo";
  /** Who keeps it: the sync, or git (a repo folder, or the person's own checkout). Null when it is left out. */
  keptBy: "otterflo" | "git" | null;
  /**
   * Folders: `upToDate`, `syncing`, `leaving` (its changes upload first, then it is left out),
   * `leftOut` or `checkout` (the person's own git checkout). Repos: a `RepoState`.
   */
  state: string;
  pending: number;
  branch: string | null;
  changed: number;
  ahead: number;
  behind: number;
  /** 0 to 1 while cloning. */
  progress: number | null;
  message: string | null;
  /** A team folder's bytes on this computer, once counted. Older apps leave it out. */
  bytes?: number | null;
  /** A team folder holds a repo folder or a git checkout: its files never go to the Trash. */
  repoInside?: boolean;
  /** A drive's repo: where Show in Finder goes, the clone (or what is in the way of its link, when that is blocked). */
  localPath?: string | null;
  /** A drive's repo: its link is in the drive (false while the path there isn't free yet; left out until it is first looked at). */
  linked?: boolean;
  /** A failed repo's next try on its own, in milliseconds since 1970. Older apps leave it out (they wait for Try again). */
  retryAt?: number | null;
}

/** D18b: a workspace folder on this computer. */
export interface FolderStatus {
  driveId: string;
  path: string;
  displayPath: string;
  state: SyncState;
  pending: number;
  spaceUsed: number | null;
  conflicts: SyncConflict[];
  repos: { total: number; copying: number };
  rows: FolderRow[];
}

/** Workspace folders on the bridge. Apps from before them don't have these. */
export interface DesktopFolders {
  folderPlan(workspaceId: string, path?: string | null, options?: AccountOption): Promise<FolderPlan>;
  /** The computer's folder picker; the folder picked, or null. */
  chooseFolder(path?: string | null): Promise<string | null>;
  /** Starts the folder at `path` (`replaceDrive` turns the drive off first), or stops it (`null`; the files stay). */
  setFolder(workspaceId: string, path: string | null, options?: AccountOption & { replaceDrive?: boolean }): Promise<void>;
  /** `refresh`: read the repos and check each one now. */
  folderStatus(workspaceId: string, options?: AccountOption & { refresh?: boolean }): Promise<FolderStatus>;
  pullRepo(workspaceId: string, path: string, options?: AccountOption): Promise<void>;
  /** Try again: clone a repo that was blocked or failed. */
  cloneRepo(workspaceId: string, path: string, options?: AccountOption): Promise<void>;
  /**
   * Leaves a team folder out (D27), or adds it back (Add, D28's Undo). Its changes here upload
   * first; with `trash`, its files here then go to the Trash (refused with `repo_inside`).
   */
  setLeftOut(workspaceId: string, path: string, leftOut: boolean, options?: AccountOption & { trash?: boolean }): Promise<void>;
  /** A terminal at a drive's or a folder's path: Terminal on the Mac, Windows Terminal or PowerShell on Windows, the default terminal on Linux. */
  openTerminal(path: string): Promise<void>;
}

/** The computer the app runs on (contracts/desktop.md, "The bridge": `platform()`). */
export type DesktopOs = "macos" | "windows" | "linux";

export type DesktopArch = "aarch64" | "x86_64";

export interface DesktopPlatform {
  os: DesktopOs;
  arch: DesktopArch;
  /** A workspace can be a drive (File Provider): macOS only. Elsewhere only workspace folders. */
  drives: boolean;
  /** "Finder", "File Explorer", "Files": where Show in … opens. */
  fileManager: string;
}

export interface OtterfloDesktop {
  /** The computer the app runs on. Apps from before Windows and Linux have none: they are the Mac (`./platform.ts`). */
  platform?(): Promise<DesktopPlatform>;
  /**
   * Shows a notification from the app (contracts/desktop.md, "The bridge"); the same `id`
   * replaces the one showing. Clicking it sends `notification` with its `id`. Apps from before
   * 2026-12-06 have none.
   */
  notify?(notice: DesktopNotice): Promise<void>;
  accounts(): Promise<DesktopAccount[]>;
  activeAccount(): Promise<DesktopAccount | null>;
  switchAccount(userId: string): Promise<void>;
  /** Opens the browser to sign in; resolves with the account, or null when it was canceled. */
  addAccount(): Promise<DesktopAccount | null>;
  signOut(userId: string): Promise<void>;
  /** `Bearer …` for the active account, or null with no one signed in. */
  authHeader(): Promise<string | null>;
  drives(): Promise<DesktopDrive[]>;
  setDrive(workspaceId: string, on: boolean, options?: AccountOption): Promise<void>;
  keepOnThisMac(path: string, on: boolean): Promise<void>;
  /** Opens the computer's file manager at `path` (Finder, File Explorer, Files); the name is the Mac's. */
  revealInFinder(path: string): Promise<void>;
  claudeCode(options?: { checkAgain?: boolean }): Promise<ClaudeCodeStatus>;
  /** `labelEdits`: also add the hook that labels Claude Code's edits (the person said yes). */
  connect(workspaceId: string, options?: AccountOption & { labelEdits?: boolean }): Promise<void>;
  disconnect(workspaceId: string, options?: AccountOption): Promise<void>;
  /** `app` left out: the one used last. `iterm` is the Mac's only. */
  openIn(workspaceId: string, app?: OpenApp | null, options?: AccountOption): Promise<void>;
  syncStatus(options?: SyncStatusOptions): Promise<DriveSyncStatus[]>;
  pauseSync(on: boolean): Promise<void>;
}

/** D19's "If this computer sleeps": ask to finish in the cloud, or wait for this computer. */
export type WhenAway = "ask" | "wait";

/** D19's card: off, waiting for the API's first answer, connected, out of reach, or refused. */
export type MacRunsState = "off" | "connecting" | "online" | "offline" | "error";

/**
 * "Run my tasks on this computer" for one account's workspace (D19; contracts/desktop.md, "Run my
 * tasks on this computer"): tasks and chats the person starts run here with their own Claude Code or
 * Codex, and chats they type with their own Antigravity.
 */
export interface MacRuns {
  on: boolean;
  /** This computer's runner id in the workspace, while it is on. */
  runnerId: string | null;
  /** "Alex's MacBook Pro": the name the web's pickers show. */
  name: string | null;
  whenAway: WhenAway;
  /** "Keep this computer awake for runs" (contracts/run-locations.md); apps from before it leave it out. */
  keepAwake?: KeepAwake;
  /** The app holds its power assertion now. */
  keepingAwake?: boolean;
  state: MacRunsState;
  /** Why, for `error`: such as a token the API refused. */
  message: string | null;
  claudeCode: {
    installed: boolean;
    version: string | null;
    /** Claude Code's ACP adapter (`claude-agent-acp`) was found. */
    adapter: boolean;
    /** "max", as `claude auth status` says. */
    plan: string | null;
    email: string | null;
    /**
     * The plan's windows Claude Code's ACP adapter reported in this app's runs, each until it
     * resets; empty until a run reports one. Apps from before 2026-11-28 don't send it.
     */
    limits?: PlanWindow[];
    /** Installing the adapter (`installClaudeAdapter`). Apps from before 2026-11-28 don't send it. */
    install?: AdapterInstall;
  };
  /** Every agent a Mac runs, in the card's order (Claude Code, Codex, then Antigravity). Apps from before 2026-11-28 don't send it. */
  agents?: MacAgentStatus[];
  /** Runs going on here for this workspace. */
  runs: number;
}

/** One agent on D19's card: the person's own CLI and its ACP adapter, as the app found them. */
export interface MacAgentStatus {
  /** The harness: `claude-code`, `codex`, `antigravity`. */
  id: string;
  /** "Claude Code", "Codex", "Antigravity". */
  name: string;
  /** Its CLI was found (Antigravity: `agy`, the app's pinned copy or the person's own path). */
  installed: boolean;
  /** "1.5.14". */
  version: string | null;
  /** Its ACP adapter was found (Antigravity: `agy` is found, as `installed`). */
  adapter: boolean;
  /** Runs here can use it: what the heartbeat lists. Antigravity: turned on, installed and signed in. */
  ready: boolean;
  /** "Max", "Plus", as its CLI says; null for a key, or signed out, and for Antigravity. */
  plan: string | null;
  email: string | null;
  /** How its CLI is signed in: Codex's `chatgpt` or `apiKey`, Claude Code's `authMethod`, Antigravity's `oauth-personal` (null signed out). */
  method: string | null;
  /** A line for the card, such as a CLI older than its adapter expects. */
  note: string | null;
  /** Its plan's windows, each until it resets. Antigravity, after a quota hit: one `quota` window until it resets. */
  limits: PlanWindow[];
  install: AdapterInstall;
  /** Antigravity's own entry only (absent or null on the others): turned on here, the person's own `agy`, and its sign-in. */
  antigravity?: AntigravitySetup | null;
}

/** Antigravity on this computer for this account (D19's Antigravity row; the person's Google sign-in in a profile of the app's own). */
export interface AntigravitySetup {
  /** The person turned Antigravity on for this account on this computer, after the notice. */
  enabled: boolean;
  /** The person's own `agy` path, when they set one instead of the app's copy. */
  own: string | null;
  signIn: AntigravitySignIn;
}

export interface AntigravitySignIn {
  state: "signedOut" | "starting" | "waitingForCode" | "verifying" | "signedIn" | "failed";
  /** Google's sign-in page while waiting for the code (the app already opened it in the browser). */
  url: string | null;
  /** Why, for `failed`. */
  message: string | null;
  /** RFC 3339, when signed in. */
  at: string | null;
}

/** One of the person's plan windows, as the agent reported it (contracts/desktop.md, "Plan limits", "Codex's limits"). */
export interface PlanWindow {
  /**
   * `five_hour` (and Codex's `<n>_hour`) is the session; `monthly` Codex's month; the `seven_day`
   * ones are weekly; `quota` is Antigravity's quota, reached (percent null, status `rejected`).
   */
  window: "five_hour" | "seven_day" | "seven_day_opus" | "seven_day_sonnet" | "monthly" | "quota" | `${number}_hour`;
  /** 0 to 100, when the adapter said. */
  percent: number | null;
  status: "allowed" | "allowed_warning" | "rejected" | null;
  /** RFC 3339. */
  resetsAt: string;
}

/** Install on D19's card (contracts/desktop.md, "Installing the adapter"). */
export interface AdapterInstall {
  state: "idle" | "installing" | "failed";
  /** Why, for `failed`. */
  message: string | null;
  /** The adapter's version Install installs: "0.109.1" (Antigravity: the pinned `agy`, "1.5.14"). */
  version: string;
  /** The app's folder has an older copy, which isn't used. */
  update: boolean;
  /** 0 to 100 while a download goes on (Antigravity's `agy`); null otherwise, and for the other agents. */
  progress?: number | null;
}

/** Run my tasks on this computer on the bridge (D19). Apps from before it don't have these. */
export interface DesktopMacRuns {
  macRuns(workspaceId: string, options?: AccountOption): Promise<MacRuns>;
  /** Turns it on or off. Refusals: `not_a_drive`, `claude_not_found`, `adapter_not_found`, `signed_out`, `network`, `failed`. */
  setMacRuns(workspaceId: string, on: boolean, options?: AccountOption): Promise<MacRuns>;
  setWhenAway(workspaceId: string, whenAway: WhenAway, options?: AccountOption): Promise<MacRuns>;
  /** "Keep this computer awake for runs": kept on this computer and sent as `PATCH /v1/runners/:id { keepAwake }`. Apps from before it don't have it. */
  setKeepAwake?(workspaceId: string, keepAwake: KeepAwake, options?: AccountOption): Promise<MacRuns>;
  /**
   * Installs Claude Code's ACP adapter, pinned, into the app's own folder, and resolves with
   * `macRuns` once it is done. Refusals: `node_not_found`, `install_failed`. Apps from before
   * 2026-11-28 don't have it.
   */
  installClaudeAdapter?(workspaceId: string, options?: AccountOption): Promise<MacRuns>;
  /**
   * The same for any agent's adapter (`"claude-code"`, `"codex"`), and for `"antigravity"`: it
   * downloads and checks the pinned `agy`. Refusals also `invalid`. Apps from before 2026-11-28 don't have it.
   */
  installAdapter?(workspaceId: string, agent: string, options?: AccountOption): Promise<MacRuns>;
  /*
   * Antigravity (D19's Antigravity row). Each resolves with `macRuns`; apps without Antigravity
   * don't have them.
   */
  /** `on`: the person's OK to the notice. Off stops listing it in the heartbeat; it doesn't sign out. */
  setAntigravity?(workspaceId: string, on: boolean, options?: AccountOption): Promise<MacRuns>;
  /** Starts Google's sign-in and opens it in the browser: `signIn.state` `waitingForCode`, with `url`. Refusals: `not_installed`, `sign_in_failed`. */
  signInAntigravity?(workspaceId: string, options?: AccountOption): Promise<MacRuns>;
  /** The code Google showed: `signedIn`. Refusals: `invalid` (not a code), `sign_in_failed` (with its message). */
  sendAntigravityCode?(workspaceId: string, code: string, options?: AccountOption): Promise<MacRuns>;
  cancelAntigravitySignIn?(workspaceId: string, options?: AccountOption): Promise<MacRuns>;
  signOutAntigravity?(workspaceId: string, options?: AccountOption): Promise<MacRuns>;
  /** The person's own `agy` instead of the app's copy, or `null` for the app's again. Refusal: `invalid`. */
  setAntigravityPath?(workspaceId: string, path: string | null, options?: AccountOption): Promise<MacRuns>;
}

/** What a private file is, as the app reads it from its name. */
export type PrivateFileKind = "env" | "signIn" | "certificate" | "serviceKey" | "settings";

/** A file of a repo that git skips, on this computer: names only, never a value (contracts/desktop.md, "Private files"). */
export interface PrivateFile {
  /** In the repo: `apps/web/.env.local`. */
  path: string;
  kind: PrivateFileKind;
  /** The names of its keys. */
  keys: string[];
  /** Its name says its keys are the live ones. */
  live: boolean;
  /** It was added and isn't on this computer anymore. */
  missing: boolean;
  /** Which runs on this computer may use it. Both false for one that is only found. */
  tasks: boolean;
  chats: boolean;
}

export interface PrivateFiles {
  /** The repo is on this computer. Without that there is nothing to find or to use. */
  cloned: boolean;
  /** The ones agents here may use. */
  files: PrivateFile[];
  /** In the repo's folder and not added. */
  found: PrivateFile[];
  /** Folders of packages, builds and logs that were passed over: `node_modules`. */
  leftOut: string[];
  /** Files the person said "Not now" to in a chat. */
  notNow: string[];
}

/** Which runs may use a private file. */
export interface PrivateFileUses {
  tasks: boolean;
  chats: boolean;
}

/** A repo's private files on the bridge. `path` is the repo's in Files. Apps from before them don't have these. */
export interface DesktopPrivateFiles {
  privateFiles(workspaceId: string, path: string, options?: AccountOption): Promise<PrivateFiles>;
  /** Adds files, or changes which runs may use them. Refusals: `not_cloned`, `invalid`. */
  addPrivateFiles(workspaceId: string, path: string, files: string[], uses: PrivateFileUses, options?: AccountOption): Promise<PrivateFiles>;
  /** Agents no longer get it. The file itself stays. */
  removePrivateFile(workspaceId: string, path: string, file: string, options?: AccountOption): Promise<PrivateFiles>;
  /** A chat doesn't ask for these again. */
  notNowPrivateFiles(workspaceId: string, path: string, files: string[], options?: AccountOption): Promise<PrivateFiles>;
  /** The computer's file picker, in the repo's folder: the file's path in the repo, or null. */
  choosePrivateFile(workspaceId: string, path: string, options?: AccountOption): Promise<string | null>;
  /** Shows it in Finder. */
  showPrivateFile(workspaceId: string, path: string, file: string, options?: AccountOption): Promise<void>;
}

/** What the app's own window needs of a page, and the menu bar extra's actions (not part of the bridge). */
export interface OtterfloDesktopShell {
  /** How high a page's top row is, for the Mac's traffic lights to stand in its middle. Missing in apps before 0.35: 48. */
  readonly topRow?: number;
  openWindow(page?: DesktopPage | null): Promise<void>;
  hideMenuBar(): Promise<void>;
  /** Fits the menu bar extra's window to its panel. */
  resize(height: number): Promise<void>;
  quit(): Promise<void>;
  /** Where updates are, as the menu's item says it; null in a build that doesn't look. Missing in apps before 0.6. */
  updates?(): Promise<DesktopUpdates | null>;
  /** As the menu's item: installs a downloaded release and restarts, or looks now. Missing in apps before 0.6. */
  checkForUpdates?(): Promise<void>;
}

/** The app's updates, for the menu bar panel: the native menu item's words, whether it can be chosen, this app's version. */
export interface DesktopUpdates {
  label: string;
  enabled: boolean;
  current: string;
}

/** A notification for the app to show: `id` 1–200 of `[A-Za-z0-9_:.-]`, `title` 1–200 characters, `body` cut at 1,000. */
export interface DesktopNotice {
  id: string;
  title: string;
  body?: string;
}

/** The ids `notify` takes, and that a clicked notification comes back with. */
export const NOTICE_ID = /^[A-Za-z0-9_:.-]{1,200}$/;

/** Pages the app can ask the workbench window to show. */
export type DesktopPage = "this-mac" | "drives" | "claude-code" | "changes" | "conflict";

/** What the app says changed (`otterflo-desktop` events on window). */
export type DesktopChange =
  | { what: "accounts"; active: string | null }
  | { what: "drives" }
  | { what: "claude-code" }
  | { what: "sync" }
  /** D19's card changed: on, off, online, a run started or ended. */
  | { what: "mac-runs" }
  /** A repo's private files: added, taken out, or for other runs. */
  | { what: "private-files" }
  /** Where updates are moved on: checking, a download, ready to install. */
  | { what: "updates" }
  | { what: "navigate"; page: DesktopPage }
  /** The person clicked a notification `notify` showed: the page that asked opens what it is about. */
  | { what: "notification"; id: string };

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

const FOLDER_METHODS: readonly (keyof DesktopFolders)[] = [
  "folderPlan",
  "chooseFolder",
  "setFolder",
  "folderStatus",
  "pullRepo",
  "cloneRepo",
  "setLeftOut",
  "openTerminal",
];

/** The bridge's workspace folder methods, or null when this app has none (or in a browser). */
export function desktopFolders(bridge: OtterfloDesktop | null = desktopBridge()): (OtterfloDesktop & DesktopFolders) | null {
  if (!bridge) return null;
  const has = FOLDER_METHODS.every((method) => typeof (bridge as unknown as Record<string, unknown>)[method] === "function");
  return has ? (bridge as OtterfloDesktop & DesktopFolders) : null;
}

const MAC_RUNS_METHODS: readonly (keyof DesktopMacRuns)[] = ["macRuns", "setMacRuns", "setWhenAway"];

/** The bridge's Run my tasks on this computer methods, or null when this app has none (or in a browser). */
export function desktopMacRuns(bridge: OtterfloDesktop | null = desktopBridge()): (OtterfloDesktop & DesktopMacRuns) | null {
  if (!bridge) return null;
  const has = MAC_RUNS_METHODS.every((method) => typeof (bridge as unknown as Record<string, unknown>)[method] === "function");
  return has ? (bridge as OtterfloDesktop & DesktopMacRuns) : null;
}

const PRIVATE_FILES_METHODS: readonly (keyof DesktopPrivateFiles)[] = ["privateFiles", "addPrivateFiles", "removePrivateFile", "notNowPrivateFiles", "choosePrivateFile", "showPrivateFile"];

/** The bridge's private file methods, or null when this app has none (or in a browser). */
export function desktopPrivateFiles(bridge: OtterfloDesktop | null = desktopBridge()): DesktopPrivateFiles | null {
  if (!bridge) return null;
  const has = PRIVATE_FILES_METHODS.every((method) => typeof (bridge as unknown as Record<string, unknown>)[method] === "function");
  return has ? (bridge as unknown as DesktopPrivateFiles) : null;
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
    case "mac-runs":
    case "private-files":
    case "updates":
      return { what };
    case "navigate": {
      const page = (detail as { page?: unknown }).page;
      return typeof page === "string" && DESKTOP_PAGES.has(page as DesktopPage) ? { what, page: page as DesktopPage } : null;
    }
    case "notification": {
      const id = (detail as { id?: unknown }).id;
      return typeof id === "string" && NOTICE_ID.test(id) ? { what, id } : null;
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

/** The app's `notify`, or null in a browser and in apps from before it. */
export function desktopNotify(bridge: OtterfloDesktop | null = desktopBridge()): ((notice: DesktopNotice) => Promise<void>) | null {
  return bridge && typeof bridge.notify === "function" ? (notice) => bridge.notify!(notice) : null;
}

/** The bridge's refusal reason (`signed_out`, `not_a_drive`, `claude_not_found`, …). */
export function bridgeErrorCode(error: unknown): string | null {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : null;
}

export function bridgeErrorMessage(error: unknown, fallback = "Something went wrong. Try again."): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
