import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { goesOut } from "@/features/chats/approval-text";
import type { Approval } from "@/features/chats/run-types";
import { approvalKeyOf } from "@/features/inbox/approval-rows";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, runPlace, type InboxCrumb, type InboxLine, type InboxRow, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, inboxApprovalsQuery } from "@/features/inbox/use-inbox";
import { leadGroups, mergeAllCards, type LeadGroup } from "./group";
import { agentsLine, mergeAllLine } from "./inbox-line";

/*
 * The Inbox's group per lead ("What people see", Inbox): the cards its subagents ask, their pushes and
 * merges, together on one page (./inbox-view.tsx). Each is a card of its own in the Inbox's list too
 * (features/inbox/approval-rows.ts), and that is what the count reads: the group only stands in their
 * place, and there is none where nobody looks at the list.
 */

export interface AgentsGroupRow extends InboxRow {
  group: LeadGroup;
}

export interface MergeAllRow extends InboxRow {
  cards: Approval[];
}

const NONE: readonly never[] = [];

/** Rows made of the cards that wait, for the panel and the page. */
function useRowsOf<T extends InboxRow>(options: InboxRowsOptions, make: (cards: readonly Approval[], viewerId: string) => T[]): InboxRows<T> {
  const { me, workspace } = useActiveWorkspace();
  const listed = options.handled !== null;
  // No reading of its own: it is the list the Inbox reads already.
  const pending = useQuery({ ...inboxApprovalsQuery(workspace.id, "pending"), enabled: listed });
  const needsYou = useMemo(() => (listed ? make(pending.data ?? [], me.user.id) : []), [listed, make, pending.data, me.user.id]);
  return { loaded: areLoaded(pending), handledLoaded: true, needsYou, handled: NONE };
}

const groupRows = (cards: readonly Approval[]): AgentsGroupRow[] => leadGroups(cards).map((group) => ({ key: group.key, at: group.at, group }));

/** Several merge cards open at once, outside a lead's group: one row offers Merge all. */
function mergeAllRows(pending: readonly Approval[], viewerId: string): MergeAllRow[] {
  const cards = mergeAllCards(
    pending.filter((card) => !card.lead),
    viewerId,
  );
  if (!cards.length) return [];
  return [{ key: "agents:merge-all", at: cards.reduce((at, card) => (card.createdAt > at ? card.createdAt : at), ""), cards }];
}

/** The lead's task or chat, then what its agents ask. */
function groupCrumbs({ group: { lead } }: AgentsGroupRow, _line: InboxLine): InboxCrumb[] {
  const what: InboxCrumb = { label: "Subagents" };
  const place = runPlace(lead);
  if (!place) return [{ label: agentDisplayName(lead.agent) }, what];
  const { label: _label, ...leads } = place;
  return [{ label: [lead.taskId, lead.title].filter(Boolean).join(" ") || "Chat", icon: lead.taskId ? "tasks" : "chats", leads }, what];
}

export const agentsInboxRows = defineInboxRows<AgentsGroupRow>({
  id: "agents",
  useRows: (options) => useRowsOf(options, groupRows),
  line: ({ group }, context) => agentsLine(group, context),
  crumbs: groupCrumbs,
  place: ({ group }) => runPlace(group.lead),
  goesOut: ({ group }) => group.cards.some(goesOut),
  holds: ({ group }, key) => group.cards.some((card) => key === approvalKeyOf(card)),
  View: lazyView(() => import("./inbox-view").then((module) => module.AgentsGroupView)),
});

export const mergeAllInboxRows = defineInboxRows<MergeAllRow>({
  id: "agents-merge",
  useRows: (options) => useRowsOf(options, mergeAllRows),
  line: ({ cards }) => mergeAllLine(cards),
  crumbs: () => [{ label: "Pull requests", icon: "git" }, { label: "Merge" }],
  View: lazyView(() => import("./inbox-view").then((module) => module.MergeAllView)),
});
