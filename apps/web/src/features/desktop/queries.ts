/**
 * The bridge's answers as queries, read again whenever the app says they changed.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { saveAtOnce } from "@/features/settings/api";
import {
  desktopBridge,
  desktopFolders,
  desktopMacRuns,
  onDesktopChange,
  type ClaudeCodeStatus,
  type DesktopAccount,
  type DesktopChange,
  type DesktopDrive,
  type DesktopFolders,
  type DesktopPlatform,
  type DesktopUpdates,
  type DriveSyncStatus,
  type FolderPlan,
  type FolderRow,
  type FolderStatus,
  type MacRuns,
  type OtterfloDesktop,
  type OtterfloDesktopShell,
} from "./bridge";
import { driveRepos } from "./folder";
import { keptAfter } from "./format";
import { macRunsBusy } from "./mac-runs";
import { desktopPlatform, guessPlatform } from "./platform";

export const desktopKeys = {
  all: ["desktop"] as const,
  accounts: ["desktop", "accounts"] as const,
  drives: ["desktop", "drives"] as const,
  claudeCode: ["desktop", "claude-code"] as const,
  sync: ["desktop", "sync"] as const,
  /** Every workspace folder's status (D18b). */
  folders: ["desktop", "folder"] as const,
  folder: (driveId: string) => ["desktop", "folder", driveId] as const,
  /** D18a's plans. */
  plans: ["desktop", "folder-plan"] as const,
  plan: (driveId: string, path: string | null) => ["desktop", "folder-plan", driveId, path ?? ""] as const,
  /** D19's card, per account and workspace. */
  macRunsAll: ["desktop", "mac-runs"] as const,
  macRuns: (userId: string, workspaceId: string) => ["desktop", "mac-runs", userId, workspaceId] as const,
  /** Every repo's private files on this computer. */
  privateFilesAll: ["desktop", "private-files"] as const,
  privateFiles: (userId: string, workspaceId: string, path: string) => ["desktop", "private-files", userId, workspaceId, path] as const,
  updates: ["desktop", "updates"] as const,
  /** The computer the app runs on: read once, it never changes. */
  platform: ["desktop", "platform"] as const,
};

/** Which queries an app change makes stale. */
export function staleKeys(change: DesktopChange): (readonly string[])[] {
  switch (change.what) {
    case "accounts":
      return [desktopKeys.accounts, desktopKeys.drives];
    case "drives":
      return [desktopKeys.drives, desktopKeys.sync, desktopKeys.folders, desktopKeys.plans, desktopKeys.macRunsAll, desktopKeys.privateFilesAll];
    case "claude-code":
      return [desktopKeys.claudeCode, desktopKeys.drives, desktopKeys.macRunsAll];
    case "mac-runs":
      return [desktopKeys.macRunsAll];
    case "private-files":
      return [desktopKeys.privateFilesAll];
    case "sync":
      return [desktopKeys.sync, desktopKeys.folders];
    case "updates":
      return [desktopKeys.updates];
    case "navigate":
    case "notification":
      return [];
  }
}

/**
 * The computer the app runs on (`platform()`): macOS, Windows or Linux, whether a workspace can be
 * a drive, and its file manager. Read once. Until the app answers, the window's own browser says
 * (`guessPlatform`), so nothing flips on Windows; apps from before it are the Mac. Safe in a
 * browser, where it is the browser's guess.
 */
export function useDesktopPlatform(): DesktopPlatform {
  const bridge = desktopBridge();
  const query = useQuery<DesktopPlatform>({
    queryKey: desktopKeys.platform,
    queryFn: () => desktopPlatform(bridge),
    enabled: bridge !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
  return query.data ?? guessPlatform(globalThis.navigator);
}

/** The bridge, which every desktop-only screen can count on. */
export function useBridge(): OtterfloDesktop {
  const bridge = desktopBridge();
  if (!bridge) throw new Error("This page is for the Otterflo app.");
  return bridge;
}

/** Keeps the desktop queries in step with the app's change events. Mount once per page tree. */
export function useDesktopEvents(): void {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onDesktopChange((change) => {
        for (const key of staleKeys(change)) void queryClient.invalidateQueries({ queryKey: key });
      }),
    [queryClient],
  );
}

export function useDesktopAccounts() {
  const bridge = useBridge();
  useDesktopEvents();
  return useQuery<DesktopAccount[]>({ queryKey: desktopKeys.accounts, queryFn: () => bridge.accounts(), staleTime: 30_000 });
}

export function useDesktopDrives() {
  const bridge = useBridge();
  useDesktopEvents();
  return useQuery<DesktopDrive[]>({ queryKey: desktopKeys.drives, queryFn: () => bridge.drives(), staleTime: 10_000 });
}

/** Keep on this Mac, for a whole drive (`path` is the drive's) or one of its folders. It shows at once, and goes back when the app refuses. */
export function useKeepOnThisMac() {
  const bridge = useBridge();
  const queryClient = useQueryClient();
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey: desktopKeys.drives,
      change: (drives: DesktopDrive[], input: { drive: DesktopDrive; path: string; keep: boolean }) => drives.map((drive) => (drive.id === input.drive.id ? keptAfter(drive, input.path, input.keep) : drive)),
      save: ({ path, keep }) => bridge.keepOnThisMac(path, keep),
      onSaved: () => void queryClient.invalidateQueries({ queryKey: desktopKeys.drives }),
    }),
  );
}

export function useClaudeCode() {
  const bridge = useBridge();
  useDesktopEvents();
  return useQuery<ClaudeCodeStatus>({ queryKey: desktopKeys.claudeCode, queryFn: () => bridge.claudeCode(), staleTime: 60_000 });
}

export function useSyncStatus() {
  const bridge = useBridge();
  useDesktopEvents();
  return useQuery<DriveSyncStatus[]>({
    queryKey: desktopKeys.sync,
    queryFn: () => bridge.syncStatus(),
    // Sync moves on its own; the app also says when.
    refetchInterval: 15_000,
  });
}

/**
 * A drive's repos for its page, as D18b's repo rows. Opening the page asks the app to read the
 * drive's repos and check each one and its link now. `repos` is null in apps from before drives
 * had repos (the section then doesn't show).
 */
export function useDriveRepos(drive: DesktopDrive | undefined): { repos: FolderRow[] | null; isPending: boolean } {
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const sync = useSyncStatus();
  const driveId = drive?.mode === "drive" ? drive.id : undefined;
  useEffect(() => {
    if (!driveId) return;
    void bridge
      .syncStatus({ refreshRepos: driveId })
      .then((statuses) => queryClient.setQueryData(desktopKeys.sync, statuses))
      .catch(() => undefined);
  }, [bridge, driveId, queryClient]);
  return { repos: driveId ? driveRepos(sync.data, driveId) : null, isPending: sync.isPending };
}

/**
 * Where the app's updates are, for the menu bar panel's row. Null data in a build that doesn't look
 * for updates, and in apps older than the shell's `updates` (the row then doesn't show).
 */
export function useDesktopUpdates(shell: OtterfloDesktopShell | null) {
  useDesktopEvents();
  return useQuery<DesktopUpdates | null>({
    queryKey: desktopKeys.updates,
    queryFn: async () => (shell?.updates ? await shell.updates() : null),
  });
}

/**
 * D19: "Run my tasks on this computer" for this account's workspace. Null data when the app is older
 * than the feature: the card then doesn't show.
 */
export function useMacRuns(workspaceId: string, userId: string) {
  const bridge = desktopMacRuns(desktopBridge());
  useDesktopEvents();
  return useQuery<MacRuns | null>({
    queryKey: desktopKeys.macRuns(userId, workspaceId),
    queryFn: () => (bridge ? bridge.macRuns(workspaceId, { userId }) : Promise.resolve(null)),
    // Online and offline move on their own; the app also says when. While an install or
    // Antigravity's sign-in goes on, every second: the download's percent moves.
    refetchInterval: (query) => (macRunsBusy(query.state.data) ? 1_000 : 15_000),
  });
}

/** The bridge with workspace folders, which the folder pages (D18a, D18b) can count on. */
export function useFolderBridge(): OtterfloDesktop & DesktopFolders {
  const bridge = desktopFolders();
  if (!bridge) throw new Error("This page is for a newer Otterflo app.");
  return bridge;
}

/** D18a: the folder `path` (or the suggestion), checked, and the tree that will be there. */
export function useFolderPlan(drive: DesktopDrive | undefined, path: string | null) {
  const bridge = useFolderBridge();
  useDesktopEvents();
  return useQuery<FolderPlan>({
    queryKey: desktopKeys.plan(drive?.id ?? "", path),
    queryFn: () => bridge.folderPlan(drive!.workspace.id, path, { userId: drive!.userId }),
    enabled: drive !== undefined,
    staleTime: 10_000,
  });
}

/** D18b: a workspace folder's sync, repos and rows. Opening the page asks the app to check every repo now. */
export function useFolderStatus(drive: DesktopDrive | undefined) {
  const bridge = useFolderBridge();
  const queryClient = useQueryClient();
  useDesktopEvents();
  const enabled = drive !== undefined && drive.mode === "folder";
  const workspaceId = drive?.workspace.id;
  const userId = drive?.userId;
  useEffect(() => {
    if (!enabled || !workspaceId) return;
    void bridge
      .folderStatus(workspaceId, { userId, refresh: true })
      .then((status) => queryClient.setQueryData(desktopKeys.folder(status.driveId), status))
      .catch(() => undefined);
  }, [bridge, enabled, workspaceId, userId, queryClient]);
  return useQuery<FolderStatus>({
    queryKey: desktopKeys.folder(drive?.id ?? ""),
    queryFn: () => bridge.folderStatus(drive!.workspace.id, { userId: drive!.userId }),
    enabled,
    refetchInterval: 15_000,
  });
}
