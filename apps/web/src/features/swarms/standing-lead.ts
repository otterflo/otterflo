import type { Chat } from "@/lib/api/types";
import type { StandingState } from "./words";

/*
 * A lead that stays (contracts/agent-swarms.md, "A lead that stays"): a chat whose agent keeps a
 * plan file and starts agents for pieces of it, across many turns and days. The list of chats says how
 * it stands ("Waiting on 2 of 5", "Idle"), and its agents' card links its plan.
 * The chat list says which chats are standing leads, beside each chat as `lead`:
 * `{ plan, going, total, needsYou }`; a chat without it is an ordinary chat.
 */

export interface StandingLead {
  /** Its plan file: `/Private/plans/<chat title> (<chat id>).md`, the chat's own. */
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
