import { ruleWords } from "@otterflo/ui/lib/rule-words";
import { listWords } from "@/features/home/words";
import { connectedBy, unsaid } from "./connected";
import type { TeamPlugin, TeamPluginMode, TeamPluginNudge } from "./types";

/* The words of a team folder's Plugins. */

export const MODE_LABEL: Record<TeamPluginMode, string> = { each_person: "Each person’s own", shared: "Shared" };

/** "every Sales folder", or "Leads" for a folder entry. */
export function placeLine(teamName: string, folder: string | null): string {
  if (!folder) return `every ${teamName} folder`;
  return folder.split("/").filter(Boolean).slice(1).join(" › ") || `every ${teamName} folder`;
}

/** "4 of 5 connected". */
export function connectedLine(plugin: Pick<TeamPlugin, "connectedCount" | "memberCount">): string {
  return `${plugin.connectedCount ?? 0} of ${plugin.memberCount} connected`;
}

/** With More detail: "Reads: Always allow", "Sending: Ask first". */
function ruleLines({ rules }: Pick<TeamPlugin, "rules">): string[] {
  const change = rules.changes;
  return [`Reads: ${ruleWords(rules.reads).label}`, change ? `${change.label.charAt(0).toUpperCase()}${change.label.slice(1)}: ${ruleWords(change.rule).label}` : null].filter((word) => word !== null);
}

/** What a plugin of the team says, and what the reader can do about it here. */
export interface TeamPluginRow {
  title: string;
  note: string[];
  /** The one button of the row. Null when nothing is left to do, or it is somebody else's to do. */
  act: "connect" | "again" | null;
  /** An account that needs a new sign-in, whoever has to do it. */
  broken: boolean;
  /** The account the row leads to. */
  account: { id: string; handle: string } | null;
}

export function teamPluginRow(plugin: TeamPlugin, teamName: string, viewerId: string, canManage: boolean, detailed = false): TeamPluginRow {
  if (!plugin.available) return { title: plugin.providerName, note: ["Not available on this server now"], act: null, broken: false, account: null };
  const rules = detailed ? ruleLines(plugin) : [];
  if (plugin.mode === "each_person") {
    const you = plugin.yourStatus;
    const mine = you?.accountId && you.handle && you.status !== "not_connected" ? { id: you.accountId, handle: you.handle } : null;
    const broken = you?.status === "needs_reconnect";
    const own = you && mine ? (broken ? `Yours, ${you.name ?? you.handle}, needs a new sign-in` : `You use ${you.name ?? you.handle}`) : null;
    const names = plugin.connectedMembers.map((person) => (person.userId === viewerId ? "you" : person.name));
    const who = detailed && names.length ? `${connectedLine(plugin)}: ${listWords(names)}` : connectedLine(plugin);
    return { title: plugin.providerName, note: [own, who, ...rules].filter((word) => word !== null), act: broken ? "again" : mine ? null : "connect", broken, account: mine };
  }
  const shared = plugin.accounts[0];
  if (!shared) return { title: plugin.providerName, note: ["No account yet"], act: canManage ? "connect" : null, broken: false, account: null };
  const title = shared.name ?? plugin.providerName;
  const more = plugin.accounts.length - 1;
  return {
    title,
    note: [
      ...unsaid({ name: title, providerName: plugin.providerName, handle: shared.handle }),
      shared.folder ? `Only in ${placeLine(teamName, shared.folder)}` : null,
      more > 0 ? `${more} more ${more === 1 ? "account" : "accounts"}` : null,
      connectedBy(plugin.connectedBy, viewerId),
      ...rules,
    ].filter((word) => word !== null),
    act: null,
    broken: plugin.accounts.some((account) => account.status === "needs_reconnect"),
    account: { id: shared.id, handle: shared.handle },
  };
}

/** The nudge's words: "Sales uses Gmail. Connect yours?" */
export function nudgeWords(nudge: Pick<TeamPluginNudge, "teamName" | "providerName" | "reminder">): { title: string; body: string } {
  if (nudge.reminder) {
    // An owner or admin's Remind (Discover's Connected tab): the person's own account needs signing in again.
    const by = nudge.reminder.by?.name;
    return {
      title: `Sign in to ${nudge.providerName} again`,
      body: `${by ? `${by} asked you to. ` : ""}Your account here needs it, so agents in ${nudge.teamName} can keep working as you.`,
    };
  }
  return {
    title: `${nudge.teamName} uses ${nudge.providerName}. Connect yours?`,
    body: "Each person uses their own here, so agents can work as you. Only you see what they read.",
  };
}
