import type { TeamPlugin, TeamPluginMode, TeamPluginNudge } from "./types";

/* The words of a teamspace's Plugins (contracts/plugins.md, "Teamspace plugins"; Paper "Teamspace plugins · Sales"). */

export const MODE_LABEL: Record<TeamPluginMode, string> = { each_person: "Each person", shared: "Shared" };

/** "every Sales folder", or "Leads" for a folder entry. */
export function placeLine(teamName: string, folder: string | null): string {
  if (!folder) return `every ${teamName} folder`;
  return folder.split("/").filter(Boolean).slice(1).join(" › ") || `every ${teamName} folder`;
}

/** "4 of 5 connected". */
export function connectedLine(plugin: Pick<TeamPlugin, "connectedCount" | "memberCount">): string {
  return `${plugin.connectedCount ?? 0} of ${plugin.memberCount} connected`;
}

/** The nudge's words (the board's): "Sales uses Gmail. Connect yours?" */
export function nudgeWords(nudge: Pick<TeamPluginNudge, "teamName" | "providerName">): { title: string; body: string } {
  return {
    title: `${nudge.teamName} uses ${nudge.providerName}. Connect yours?`,
    body: "Each person uses their own here, so agents can work as you. Only you see what they read.",
  };
}
