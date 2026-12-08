import type { TeamPluginNudge } from "./types";

/*
 * "Not now" on a teamspace plugin nudge (contracts/plugins.md, "On screen"): hidden on this device
 * for 7 days, per workspace, team and provider. Kept in local storage; nothing on the server.
 */

/** How long Not now hides a nudge. */
export const NUDGE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

const keyOf = (workspaceId: string, nudge: Pick<TeamPluginNudge, "teamId" | "provider">) => `otterflo:nudge:${workspaceId}:${nudge.teamId}:${nudge.provider}`;

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage === "undefined" ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

/** Whether Not now still hides this nudge. */
export function isSnoozed(workspaceId: string, nudge: Pick<TeamPluginNudge, "teamId" | "provider">, now = Date.now()): boolean {
  const until = Number(storage()?.getItem(keyOf(workspaceId, nudge)) ?? 0);
  return Number.isFinite(until) && until > now;
}

/** Hides the nudge for 7 days on this device. */
export function snoozeNudge(workspaceId: string, nudge: Pick<TeamPluginNudge, "teamId" | "provider">, now = Date.now()): void {
  try {
    storage()?.setItem(keyOf(workspaceId, nudge), String(now + NUDGE_SNOOZE_MS));
  } catch {
    // Private mode or a full store: it shows again next time.
  }
}
