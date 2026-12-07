import type { Chat } from "@/lib/api/types";
import { standingWord, type StandingState } from "./words";

/*
 * A lead that stays (contracts/agent-swarms.md, "A lead that stays"): a chat whose agent keeps a
 * plan file and starts agents for pieces of it, across many turns and days. Chats pins it with its
 * state ("Waiting on 2 of 5", "Needs you", "Working", "Idle"), and its agents card links its plan.
 * The chat list says which chats are standing leads, beside each chat as `lead`:
 * `{ plan, going, total, needsYou }`; a chat without it is an ordinary chat.
 */

export interface StandingLead {
  /** Its plan file: `/My files/plans/<chat title> (<chat id>).md`, the chat's own. */
  plan: string | null;
  /** Its agents going now, of all it started. */
  going: number;
  total: number;
  /** Cards waiting for the person, its agents' included. */
  needsYou: number;
}

type Data = Record<string, unknown>;
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

/** The chat's `lead`, or null for an ordinary chat. */
export function standingLeadOf(chat: Pick<Chat, "id"> & { lead?: unknown }): StandingLead | null {
  const lead = chat.lead && typeof chat.lead === "object" ? (chat.lead as Data) : null;
  if (!lead) return null;
  const plan = typeof lead.plan === "string" && lead.plan.startsWith("/") ? lead.plan : null;
  return { plan, going: count(lead.going), total: count(lead.total), needsYou: count(lead.needsYou) };
}

/** Its state, from the chat's run and its agents: needing the person first, then waiting, working, idle. */
export function standingState(chat: Pick<Chat, "activeRun">, lead: StandingLead): StandingState {
  if (lead.needsYou > 0 || chat.activeRun?.status === "waiting_approval") return { kind: "needs_you" };
  const status = chat.activeRun?.status as string | undefined;
  if (status === "waiting_helpers" || (!status && lead.going > 0)) return { kind: "waiting", going: lead.going, total: Math.max(lead.total, lead.going) };
  if (status === "running" || status === "queued") return { kind: "working" };
  return { kind: "idle" };
}

/** The word Chats shows in place of the time. */
export function standingText(chat: Pick<Chat, "id" | "activeRun"> & { lead?: unknown }): string | null {
  const lead = standingLeadOf(chat);
  return lead ? standingWord(standingState(chat, lead)) : null;
}

const GROUP_LABELS: Record<string, string> = { pinned: "Pinned", shared: "Shared with you", own: "Your chats" };

/**
 * Standing leads sit with the pinned chats, at the top of Chats (chats/activity.tsx), whatever
 * group they were in. The chats themselves stay as they are, so their menus still say Pin.
 */
export function withStandingLeads<T extends object>(groups: ReadonlyArray<{ id: string; label: string | null; chats: T[] }>): Array<{ id: string; label: string | null; chats: T[] }> {
  const isLead = (chat: T) => {
    const lead = (chat as { lead?: unknown }).lead;
    return Boolean(lead && typeof lead === "object");
  };
  const leads = groups.filter((group) => group.id !== "pinned").flatMap((group) => group.chats.filter(isLead));
  if (leads.length === 0) return [...groups];
  const pinned = groups.find((group) => group.id === "pinned");
  const rest = groups
    .filter((group) => group.id !== "pinned")
    .map((group) => ({ ...group, label: group.label ?? GROUP_LABELS[group.id] ?? null, chats: group.chats.filter((chat) => !isLead(chat)) }))
    .filter((group) => group.chats.length > 0);
  return [{ id: "pinned", label: GROUP_LABELS.pinned!, chats: [...leads, ...(pinned?.chats ?? [])] }, ...rest];
}
