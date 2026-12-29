import { createContext, useContext } from "react";
import type { Me, WorkspaceSummary } from "./types";

export interface ActiveWorkspace {
  me: Me;
  workspace: WorkspaceSummary;
}

/**
 * The workspace in the URL (`/w/{slug}`), as the app frame chose it in its last render. Screens
 * read this rather than the `me` query: a screen can re-render before the frame when `me` changes,
 * and during a switch it would see the new workspace next to the old one's files (and prune its
 * tabs against them).
 */
export const ActiveWorkspaceContext = createContext<ActiveWorkspace | null>(null);

/** The signed-in person and the workspace in the URL, for screens under the app frame. */
export function useActiveWorkspace(): ActiveWorkspace {
  const active = useContext(ActiveWorkspaceContext);
  if (!active) throw new Error("useActiveWorkspace is for screens under the app frame (shell/app-frame.tsx).");
  return active;
}

/** "Owner", "Admin", "Member". */
export function roleLabel(role: WorkspaceSummary["role"]): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** Up to two initials: "Alex Morgan" → "AM", "sam@acme.example" → "S". */
export function initials(name: string): string {
  const words = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  // By whole characters: an emoji is two of a string's units, and half of one draws as a box.
  const first = (word: string) => Array.from(word)[0]!;
  return (words.length === 1 ? first(words[0]!) : first(words[0]!) + first(words.at(-1)!)).toUpperCase();
}
