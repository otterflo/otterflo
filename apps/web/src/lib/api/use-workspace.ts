import { useSuspenseQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { activeWorkspace, meQuery } from "./queries";
import type { Me, WorkspaceSummary } from "./types";

export interface ActiveWorkspace {
  me: Me;
  workspace: WorkspaceSummary;
}

/**
 * The workspace the app frame chose in its last render. Screens read this rather than the `me`
 * query: a screen can re-render before the frame when `me` changes, and during a switch it would
 * see the new workspace next to the old one's files (and prune its tabs against them).
 */
export const ActiveWorkspaceContext = createContext<ActiveWorkspace | null>(null);

/** Straight from the `me` query: only for the app frame, which shares the result with the screens. */
export function useActiveWorkspaceQuery(): ActiveWorkspace {
  const { data: me } = useSuspenseQuery(meQuery());
  const workspace = activeWorkspace(me);
  if (!workspace) throw new Error("No active workspace. The app route's guard should have redirected.");
  return { me, workspace };
}

/** The signed-in person and their active workspace, for screens under the app frame. */
export function useActiveWorkspace(): ActiveWorkspace {
  const active = useContext(ActiveWorkspaceContext);
  if (!active) throw new Error("useActiveWorkspace is for screens under the app frame (shell/app-frame.tsx).");
  return active;
}

/** "Owner", "Admin", "Member". */
export function roleLabel(role: WorkspaceSummary["role"]): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** Up to two initials: "Priya Shah" → "PS", "sam@northwind.co" → "S". */
export function initials(name: string): string {
  const words = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.charAt(0).toUpperCase();
  return (words[0]!.charAt(0) + words[words.length - 1]!.charAt(0)).toUpperCase();
}
