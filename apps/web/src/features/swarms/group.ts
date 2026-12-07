import { canAllow, toolName } from "@/features/chats/approval-text";
import { parseApprovals, type Approval } from "@/features/chats/run-types";
import { parseActiveRuns, type ActiveRunEntry } from "@/features/runs/api";
import type { InFlightRaw } from "./parse";
import { readAskToMerge } from "./parse";
import type { ApprovalLead, InFlightLead, InFlightPullRequest } from "./types";

/*
 * How the Inbox and In flight put a lead's things together (contracts/agent-swarms.md, "What
 * people see"; "In flight"): a group per lead for its agents' cards, every open card oldest
 * first, and the runs going now by place. Plain data, so the rules are tested without a browser.
 */

/** Decision cards (contracts/agent-swarms.md, "Asking the person"): their own buttons, not Allow and Deny. */
export const DECISION_TOOLS = new Set(["ask_person", "ask_to_merge"]);

export function isDecisionCard(approval: Pick<Approval, "tool">): boolean {
  return DECISION_TOOLS.has(toolName(approval.tool));
}

export function isStartCard(approval: Pick<Approval, "tool">): boolean {
  return toolName(approval.tool) === "start_helpers";
}

const leadKey = (lead: ApprovalLead) => lead.runId ?? `connection:${lead.connectionId}`;

/** A card an agent a lead started asks, still waiting: it sits in its lead's group. */
export function inLeadGroup(approval: Pick<Approval, "status" | "lead">): boolean {
  return approval.status === "pending" && Boolean(approval.lead && (approval.lead.runId || approval.lead.connectionId));
}

export interface LeadGroup {
  /** `agents:<lead run>`, unique among the Inbox's rows. */
  key: string;
  /** The newest card's time: where the group sits in the Inbox. */
  at: string;
  lead: ApprovalLead;
  /** Its agents' cards, oldest first; each is answered on its own. */
  cards: Approval[];
  /** How many of its agents ask (one card each, or more). */
  agents: number;
  /** The person its cards wait for. */
  person: { userId: string; name: string } | null;
}

const time = (iso: string) => {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
};

/** The pending cards of agents leads started, a group per lead, newest group first. */
export function leadGroups(approvals: readonly Approval[]): LeadGroup[] {
  const groups = new Map<string, LeadGroup>();
  for (const approval of approvals) {
    if (!inLeadGroup(approval)) continue;
    const lead = approval.lead!;
    const key = `agents:${leadKey(lead)}`;
    const group = groups.get(key) ?? { key, at: approval.createdAt, lead, cards: [], agents: 0, person: approval.requestedFor ?? null };
    group.cards.push(approval);
    if (time(approval.createdAt) > time(group.at)) group.at = approval.createdAt;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      cards: [...group.cards].sort((a, b) => time(a.createdAt) - time(b.createdAt)),
      agents: new Set(group.cards.map((card) => card.runId)).size,
    }))
    .sort((a, b) => time(b.at) - time(a.at));
}

/**
 * The pushes Allow all answers ("Decided", 9: `git_push` only): pending, for this person, and
 * whole (a card whose input was cut can't be allowed). Only when there are two or more.
 */
export function allowAllCards(group: Pick<LeadGroup, "cards">, viewerId: string): Approval[] {
  const pushes = group.cards.filter((card) => toolName(card.tool) === "git_push" && card.status === "pending" && card.requestedFor.userId === viewerId && canAllow(card));
  return pushes.length >= 2 ? pushes : [];
}

/** The merge cards Merge all answers: open, for this person, and mergeable now. Only when there are two or more. */
export function mergeAllCards(cards: readonly Approval[], viewerId: string): Approval[] {
  const merges = cards.filter((card) => {
    if (toolName(card.tool) !== "ask_to_merge" || card.status !== "pending" || card.requestedFor.userId !== viewerId) return false;
    const merge = readAskToMerge(card);
    return Boolean(merge) && merge!.pullRequest?.state !== "merged" && merge!.pullRequest?.state !== "closed" && !merge!.pullRequest?.blocked;
  });
  return merges.length >= 2 ? merges : [];
}

/** Runs going now, by place: the most first ("3 on Alex's MacBook Pro, 5 in Otterflo cloud"). */
export interface PlaceGroup {
  name: string;
  kind: string;
  count: number;
  runs: ActiveRunEntry[];
}

export function runsByPlace(runs: readonly ActiveRunEntry[]): PlaceGroup[] {
  const groups = new Map<string, PlaceGroup>();
  for (const run of runs) {
    const key = `${run.place.kind}:${run.place.name}`;
    const group = groups.get(key) ?? { name: run.place.name, kind: run.place.kind, count: 0, runs: [] };
    group.count++;
    group.runs.push(run);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface InFlightSections {
  /** Every open card, oldest first. */
  needsYou: Approval[];
  /** Each lead with the agents it started. */
  leads: InFlightLead[];
  pullRequests: InFlightPullRequest[];
  /** Runs going now, by place. */
  places: PlaceGroup[];
  /** The page's numbers came from the In flight route (false: from the Inbox and the Running list). */
  complete: boolean;
}

/**
 * In flight's four sections. On a server without the In flight route the cards and the runs
 * still come from the approvals and Running lists; agents at work and pull requests wait for it.
 */
export function inFlightSections(raw: InFlightRaw | null, fallback: { cards: readonly Approval[]; runs: readonly ActiveRunEntry[] }): InFlightSections {
  const cards = raw ? parseApprovals(raw.cards) : [...fallback.cards];
  const runs = raw ? parseActiveRuns(raw.runs) : [...fallback.runs];
  return {
    needsYou: cards.filter((card) => card.status === "pending").sort((a, b) => time(a.createdAt) - time(b.createdAt)),
    leads: raw?.leads ?? [],
    pullRequests: raw?.pullRequests ?? [],
    places: runsByPlace(runs),
    complete: raw !== null,
  };
}
