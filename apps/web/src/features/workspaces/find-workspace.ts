import type { WorkspaceSummary } from "@/lib/api/types";

/** From this many on, "Choose a workspace" has a field to find one. */
export const MANY_WORKSPACES = 10;

/** The workspaces whose name or address holds what was typed, in the order they came; those whose name starts with it first. */
export function matchingWorkspaces<W extends Pick<WorkspaceSummary, "name" | "slug">>(workspaces: readonly W[], typed: string): W[] {
  const words = typed.trim().toLowerCase();
  if (!words) return [...workspaces];
  const found = workspaces.filter((workspace) => workspace.name.toLowerCase().includes(words) || workspace.slug.includes(words));
  const first = (workspace: W) => (workspace.name.toLowerCase().startsWith(words) ? 0 : 1);
  return found.sort((one, other) => first(one) - first(other));
}
