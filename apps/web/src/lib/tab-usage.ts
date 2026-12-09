import { readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";

/*
 * When each open tab was last opened or brought forward, per person, workspace and pane, on this
 * device: Home's tab caps close the least recently used first (features/home/home-keeps.ts).
 */

type Usage = Record<string, number>;
const isUsage = (value: unknown): value is Usage =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every((each) => typeof each === "number");

const keyOf = (pane: "files" | "chats", workspaceId: string) => personKey(`otterflo.tab-used.${pane}.${workspaceId}`);

export function tabUsage(pane: "files" | "chats", workspaceId: string): Usage {
  return readStored(keyOf(pane, workspaceId), {}, isUsage);
}

/** `id` was opened or brought forward now. */
export function recordTabUse(pane: "files" | "chats", workspaceId: string, id: string, now = Date.now()): void {
  const usage = tabUsage(pane, workspaceId);
  usage[id] = now;
  writeStored(keyOf(pane, workspaceId), usage);
}

/** Forgets tabs no longer open. */
export function pruneTabUse(pane: "files" | "chats", workspaceId: string, open: readonly string[]): void {
  const usage = tabUsage(pane, workspaceId);
  const kept = Object.fromEntries(Object.entries(usage).filter(([id]) => open.includes(id)));
  if (Object.keys(kept).length !== Object.keys(usage).length) writeStored(keyOf(pane, workspaceId), kept);
}
