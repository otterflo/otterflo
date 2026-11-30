import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { readStored, writeStored } from "@/lib/local-storage";

/*
 * Where `/` and old links without `/w/` go (contracts/web-addresses.md, "Global pages"): the last
 * workspace this browser opened; else the only one; else nowhere, and the picker asks (W90).
 */

const KEY = "otterflo.workspace.last";
const isString = (value: unknown): value is string => typeof value === "string";

/** Notes the workspace a page just opened in. Each tab writes its own; the last one wins. */
export function rememberWorkspace(workspaceId: string): void {
  writeStored(KEY, workspaceId);
}

/** The workspace `/` opens, or null when the person picks (W90). */
export function homeWorkspace(me: Me, remembered: string | null = readStored(KEY, null, isString)): WorkspaceSummary | null {
  const last = remembered ? me.workspaces.find((workspace) => workspace.id === remembered) : undefined;
  if (last) return last;
  return me.workspaces.length === 1 ? me.workspaces[0]! : null;
}
