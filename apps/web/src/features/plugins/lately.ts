/*
 * What Lately says (W142, W142b; contracts/plugins.md, "Activity"): each item's outcome, who did it
 * where, and a plugin's newest item in one line. Plain functions, tested on their own.
 */
import { firstName, timeAgo } from "@/features/chats/format";
import type { LatelyItem, LatelyWhere, PluginLately } from "./types";

export type LatelyTone = "working" | "waiting" | "success" | "muted" | "destructive" | "off";

/**
 * An item's outcome: "Working" while its run goes on, "Waiting for you", "Sam Taylor said yes",
 * "Ran on its own" (a change no one was asked about), "Off · didn't run". A change that failed may
 * have been made with only its answer lost, so its words leave that open.
 */
export function latelyOutcome(item: Pick<LatelyItem, "outcome" | "live" | "effect" | "decidedBy" | "waitingFor">, viewerId: string): { text: string; tone: LatelyTone } {
  switch (item.outcome) {
    case "waiting":
      return { text: !item.waitingFor || item.waitingFor.userId === viewerId ? "Waiting for you" : `Waiting for ${firstName(item.waitingFor.name)}`, tone: "waiting" };
    case "running":
      return { text: "Working", tone: "working" };
    case "refused":
      return { text: "Off · didn’t run", tone: "off" };
    case "allowed":
      return { text: item.decidedBy ? `${item.decidedBy.name} said yes` : "Allowed", tone: "success" };
    case "denied":
      return { text: item.decidedBy ? `${item.decidedBy.name} said no` : "Denied", tone: "destructive" };
    case "expired":
      return { text: "Nobody answered", tone: "muted" };
    case "failed":
      return { text: item.effect === "change" ? "Failed or no answer" : "Failed", tone: "destructive" };
    case "canceled":
      return { text: "Canceled", tone: "muted" };
    default:
      if (item.live) return { text: "Working", tone: "working" };
      return { text: item.effect === "change" ? "Ran on its own" : "Ran", tone: "muted" };
  }
}

/** Where an item happened: "task HRTH-3", "Spring launch notes", "Routine · Tag gift-guide orders". */
export function wherePart(where: LatelyWhere | null): string | null {
  if (!where) return null;
  if (where.kind === "routine") return `Routine · ${where.name}`;
  if (where.kind === "task") return where.title ? `${where.taskId} ${where.title}` : `task ${where.taskId}`;
  return where.title ? where.title : "a chat";
}

/** Who did it, for whom: "Claude Code for Sam Taylor", "Claude Code for you", or the person alone. */
export function whoPart(item: Pick<LatelyItem, "agent" | "person">, viewerId: string): string | null {
  const person = item.person ? (item.person.userId === viewerId ? "you" : item.person.name) : null;
  if (item.agent && person) return `${item.agent.name} for ${person}`;
  return item.agent?.name ?? (person === "you" ? "You" : person);
}

/**
 * A Lately row's gray line (W142b): the ability, who, where. "Update stock · Claude Code for Sam
 * Taylor · task HRTH-3", "Tag orders · Routine · Tag gift-guide orders".
 */
export function latelyPlace(item: Pick<LatelyItem, "ability" | "agent" | "person" | "where">, viewerId: string): string {
  const ability = item.ability?.label ?? null;
  if (item.where?.kind === "routine") return [ability, wherePart(item.where)].filter(Boolean).join(" · ");
  return [ability, whoPart(item, viewerId), wherePart(item.where)].filter(Boolean).join(" · ");
}

/**
 * A plugin's Lately on the home's Connected row: its working run, an item waiting for the
 * person, or its newest item with when. Null when nothing happened yet.
 */
export function latelyLine(lately: Pick<PluginLately, "latest" | "live"> | undefined, viewerId: string, now = new Date()): { text: string; tone: LatelyTone } | null {
  const latest = lately?.latest;
  if (!latest) return lately?.live ? { text: "An agent is using it", tone: "working" } : null;
  if (latest.outcome === "waiting") return { text: `${latelyOutcome(latest, viewerId).text} · ${latest.summary}`, tone: "waiting" };
  if (lately?.live) return { text: `${latest.agent?.name ?? "An agent"} is using it`, tone: "working" };
  const outcome = latelyOutcome(latest, viewerId);
  const who = latest.agent?.name ?? (latest.person ? (latest.person.userId === viewerId ? "You" : latest.person.name) : null);
  const tail = outcome.tone === "off" || outcome.tone === "destructive" ? outcome.text : timeAgo(latest.at, now);
  return { text: [latest.summary, who, tail].filter(Boolean).join(" · "), tone: outcome.tone === "off" ? "off" : "muted" };
}

/** Each day's bar, as a share of the busiest day (at least a sliver for a day with any). */
export function barHeights(days: readonly number[]): number[] {
  const most = Math.max(0, ...days);
  return days.map((count) => (count === 0 || most === 0 ? 0 : Math.max(0.18, count / most)));
}
