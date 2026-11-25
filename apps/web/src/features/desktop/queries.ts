/**
 * The bridge's answers as queries, read again whenever the app says they changed.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  desktopBridge,
  onDesktopChange,
  type ClaudeCodeStatus,
  type DesktopAccount,
  type DesktopChange,
  type DesktopDrive,
  type DriveSyncStatus,
  type OtterfloDesktop,
} from "./bridge";

export const desktopKeys = {
  all: ["desktop"] as const,
  accounts: ["desktop", "accounts"] as const,
  drives: ["desktop", "drives"] as const,
  claudeCode: ["desktop", "claude-code"] as const,
  sync: ["desktop", "sync"] as const,
};

/** Which queries an app change makes stale. */
export function staleKeys(change: DesktopChange): (readonly string[])[] {
  switch (change.what) {
    case "accounts":
      return [desktopKeys.accounts, desktopKeys.drives];
    case "drives":
      return [desktopKeys.drives, desktopKeys.sync];
    case "claude-code":
      return [desktopKeys.claudeCode, desktopKeys.drives];
    case "sync":
      return [desktopKeys.sync];
    case "navigate":
      return [];
  }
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
