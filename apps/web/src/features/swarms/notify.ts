import { approvalLabel } from "@/features/chats/approval-text";
import type { Approval } from "@/features/chats/run-types";
import { leadGroups, type LeadGroup } from "./group";
import { agentsText } from "./words";

/*
 * The grouped notification ("What people see", "Needs you" signals): when a subagent a lead started
 * needs the person, the Otterflo app says so, only while the person isn't viewing that chat or
 * task, at most once per tree every 30 seconds ("2 subagents Claude Code started need you"), and it
 * opens the lead's group in the Inbox. The web app in the app's window plans them from the
 * person's pending cards, and the app shows them (its bridge's `notify`). Plain data, with the
 * clock passed in, so the rules are tested without timers.
 */

/** At most one notification per tree this often. */
export const NOTICE_EVERY_MS = 30_000;

/** What the person has on screen, in a window they are looking at; null when they look at nothing of ours. */
export type Viewing = { chatId: string | null; taskId: string | null; /** What the Inbox has open: a lead's group, or one card. */ item?: string | null } | null;

export interface AgentsNotice {
  /** `agents:<workspaceId>:<tree>`: names the notification, and a tree's next one replaces it. */
  id: string;
  /** The lead's key: its run, or `connection:<id>` for a local agent's swarm. */
  tree: string;
  title: string;
  body: string;
  /** The cards it tells of. */
  cards: string[];
}

const NOTICE_ID = /^agents:([A-Za-z0-9_.-]+):([A-Za-z0-9_:.-]+)$/;

/** A notification's id for a tree: only the characters the app's `notify` takes. */
export function noticeId(workspaceId: string, tree: string): string {
  return `agents:${workspaceId}:${tree}`.replace(/[^A-Za-z0-9_:.-]/g, "-").slice(0, 200);
}

/** What a clicked notification opens: its workspace and the lead's group. Null for any other id. */
export function readNoticeId(id: string): { workspaceId: string; tree: string } | null {
  const match = NOTICE_ID.exec(id);
  return match ? { workspaceId: match[1]!, tree: match[2]! } : null;
}

/** The tree a group's key names (`agents:<tree>`, ./group.ts). */
const treeOf = (group: LeadGroup) => group.key.replace(/^agents:/, "");

const same = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/** Whether the person is looking at the tree: its group in the Inbox, its lead's chat or task, or the task of one of the agents asking. */
export function isViewing(group: Pick<LeadGroup, "key" | "lead" | "cards">, viewing: Viewing): boolean {
  if (!viewing) return false;
  if (viewing.item && (viewing.item === group.key || group.cards.some((card) => viewing.item === `approval:${card.id}`))) return true;
  if (same(group.lead.chatId, viewing.chatId) || same(group.lead.taskId, viewing.taskId)) return true;
  return group.cards.some((card) => same(card.run?.taskId, viewing.taskId) || same(card.run?.chatId, viewing.chatId));
}

/** "2 subagents Claude Code started need you". */
export function needYouTitle(agents: number, leadAgent: string): string {
  return `${agentsText(agents)} ${leadAgent || "an agent"} started ${agents === 1 ? "needs" : "need"} you`;
}

/** A tree's notification: one agent asking names it and what it asks; several are counted, with what they ask. */
export function noticeOf(group: LeadGroup, workspaceId: string): AgentsNotice {
  const tree = treeOf(group);
  // What each asks, as its card's title says it (its question's words otherwise).
  const labels = [...new Set(group.cards.map((card) => card.title?.trim() || approvalLabel(card)).filter(Boolean))];
  const body = labels.length > 2 ? `${labels.slice(0, 2).join(" · ")} · ${labels.length - 2} more` : labels.join(" · ");
  const first = group.cards[0]!;
  const agent = first.run?.agent.name?.trim();
  const title =
    group.agents === 1 && agent
      ? `${agent}${first.run?.taskId ? ` on ${first.run.taskId}` : ""} needs you`
      : needYouTitle(Math.max(group.agents, 1), group.lead.agent.name);
  return { id: noticeId(workspaceId, tree), tree, title, body, cards: group.cards.map((card) => card.id) };
}

/**
 * Plans the notifications from the person's pending cards. It keeps which cards it told of and
 * when it last told of each tree: a new card in a tree told of under 30 seconds ago waits, and
 * the plan says when to look again (`nextAt`), when it goes out with whatever else came by then.
 */
export class AgentsNoticePlanner {
  readonly #workspaceId: string;
  readonly #told = new Set<string>();
  readonly #lastAt = new Map<string, number>();

  constructor(workspaceId: string) {
    this.#workspaceId = workspaceId;
  }

  /** The cards waiting when the page loaded: the person had them already, so they make no notification. */
  seed(cards: readonly Approval[], userId: string): void {
    for (const card of this.#pending(cards, userId)) this.#told.add(card.id);
  }

  plan(cards: readonly Approval[], viewer: { userId: string; viewing: Viewing }, now: number): { notices: AgentsNotice[]; nextAt: number | null } {
    const pending = this.#pending(cards, viewer.userId);
    // Cards answered or gone since: forgotten, so the set stays as small as the Inbox.
    const open = new Set(pending.map((card) => card.id));
    for (const id of [...this.#told]) if (!open.has(id)) this.#told.delete(id);

    const notices: AgentsNotice[] = [];
    let nextAt: number | null = null;
    for (const group of leadGroups(pending)) {
      const fresh = group.cards.filter((card) => !this.#told.has(card.id));
      if (fresh.length === 0) continue;
      // On screen already: its card shows where the person looks, and they have seen it.
      if (isViewing(group, viewer.viewing)) {
        for (const card of fresh) this.#told.add(card.id);
        continue;
      }
      const last = this.#lastAt.get(group.key);
      if (last !== undefined && now - last < NOTICE_EVERY_MS) {
        const at = last + NOTICE_EVERY_MS;
        nextAt = nextAt === null ? at : Math.min(nextAt, at);
        continue;
      }
      notices.push(noticeOf(group, this.#workspaceId));
      for (const card of group.cards) this.#told.add(card.id);
      this.#lastAt.set(group.key, now);
    }
    return { notices, nextAt };
  }

  /** Pending cards for the person from agents a lead started. */
  #pending(cards: readonly Approval[], userId: string): Approval[] {
    return cards.filter((card) => card.status === "pending" && card.requestedFor.userId === userId && Boolean(card.lead && (card.lead.runId || card.lead.connectionId)));
  }
}
