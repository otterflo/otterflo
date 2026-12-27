import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { GitMergeIcon, HugeiconsIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { chatKeys, chatsApi } from "@/features/chats/api";
import { ApprovalInput } from "@/features/chats/approval-input";
import { approvalLabel, canAllow, goesOut, toolName } from "@/features/chats/approval-text";
import { useWaitingCards } from "@/features/chats/card-clicks";
import { timeAgo } from "@/features/chats/format";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import { defineInboxRows, type InboxNavigate, type InboxOpenItem, type InboxRow, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { inboxApprovalsQuery } from "@/features/inbox/use-inbox";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { DecisionCard, isReadableDecision } from "./decision-card";
import { allowAllCards, leadGroups, mergeAllCards, type LeadGroup } from "./group";
import { leadGroupTitle } from "./words";

/*
 * The Inbox's group per lead ("What people see", Inbox): "Claude Code for Alex Morgan · 3 subagents
 * it started", holding the cards its subagents ask, their pushes and merges. Each card is answered
 * on its own; Allow all answers the group's pushes (`git_push` only, every card's commits and
 * files in view), and Merge all its merge cards. The Inbox keeps counting cards: the group is a
 * way to see them together, so the badge reads none of these rows (./group.ts, `inLeadGroup`).
 */

export interface AgentsGroupRow extends InboxRow {
  group: LeadGroup;
}

function useAgentsGroupRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  // The page only: the badge and the side panel count each card in the Inbox's own list.
  const page = options.handled !== null;
  const pending = useQuery({ ...inboxApprovalsQuery(workspace.id, "pending"), enabled: page });
  const needsYou: AgentsGroupRow[] = page ? leadGroups(pending.data ?? []).map((group) => ({ key: group.key, at: group.at, group })) : [];
  return { loaded: !page || pending.isSuccess || pending.isError, needsYou, handled: [] as AgentsGroupRow[] };
}

/** "2 pushes · 1 merge · 1 question": what the group's cards ask, at a glance. */
export function groupSummary(cards: readonly Approval[]): string {
  const counts = new Map<string, number>();
  for (const card of cards) {
    const tool = toolName(card.tool);
    const kind = tool === "git_push" ? "push" : tool === "ask_to_merge" ? "merge" : tool === "ask_person" ? "question" : "approval";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const word = (kind: string, count: number) => (kind === "push" ? (count === 1 ? "push" : "pushes") : count === 1 ? kind : `${kind}s`);
  return ["push", "merge", "question", "approval"].flatMap((kind) => (counts.get(kind) ? [`${counts.get(kind)} ${word(kind, counts.get(kind)!)}`] : [])).join(" · ");
}

export interface AgentsGroupViewProps {
  group: LeadGroup;
  selected: boolean;
  viewerId: string;
  logoFor: (agentId: string) => AgentLogoProps["agent"];
  deciding: Readonly<Record<string, ApprovalDecision>>;
  onSelect: () => void;
  onOpen: () => void;
  onDecide: (card: Approval, decision: ApprovalDecision, message?: string) => void;
  onAllowAll: (cards: Approval[]) => void;
}

function GroupCard({ card, viewerId, logoFor, deciding, onDecide }: Pick<AgentsGroupViewProps, "viewerId" | "logoFor" | "deciding"> & { card: Approval; onDecide: (decision: ApprovalDecision, message?: string) => void }) {
  const agentId = card.run?.agent.id ?? "";
  const agentName = agentDisplayName({ id: agentId, name: card.run?.agent.name });
  if (isReadableDecision(card)) {
    return (
      <li>
        <DecisionCard approval={card} agent={logoFor(agentId)} agentName={agentName} viewerId={viewerId} deciding={deciding[card.id]} onDecide={onDecide} />
      </li>
    );
  }
  const mine = card.requestedFor.userId === viewerId;
  const busy = deciding[card.id] !== undefined;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3" data-approval-card={card.id} data-goes-out={goesOut(card) || undefined}>
      <div className="flex min-w-0 items-center gap-2">
        <AgentLogo agent={logoFor(agentId)} size={18} builtInMark="sparkle" />
        {card.run?.taskId ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{card.run.taskId}</span> : null}
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{approvalLabel(card)}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(card.createdAt)}</span>
      </div>
      <ApprovalInput approval={card} agentName={agentName} mine={mine} className="bg-background py-2" />
      {mine ? (
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" loading={deciding[card.id] === "deny"} disabled={busy} onClick={() => onDecide("deny")}>
            Deny
          </Button>
          <Button size="sm" loading={deciding[card.id] === "allow_once"} disabled={busy || !canAllow(card)} onClick={() => onDecide("allow_once")}>
            Allow once
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function AgentsGroupView({ group, selected, viewerId, logoFor, deciding, onSelect, onOpen, onDecide, onAllowAll }: AgentsGroupViewProps) {
  const leadAgent = agentDisplayName(group.lead.agent);
  const title = leadGroupTitle(leadAgent, group.person?.name ?? null, group.agents);
  const pushes = allowAllCards(group, viewerId);
  const merges = mergeAllCards(group.cards, viewerId);
  const busy = Object.keys(deciding).length > 0;
  // Once a card is answered the next one stands where it stood: a click already on its way isn't an answer to it.
  const { onClickCapture } = useWaitingCards(group.cards);
  return (
    <div
      role="listitem"
      data-inbox-key={group.key}
      aria-selected={selected}
      tabIndex={-1}
      onClickCapture={onClickCapture}
      onClick={selected ? undefined : onSelect}
      onDoubleClick={onOpen}
      className={cn("flex shrink-0 cursor-default flex-col border-b border-border px-4 outline-none", selected ? "gap-3 bg-muted pt-3 pb-3.5" : "h-13.5 justify-center hover:bg-muted/60")}
    >
      <div className="flex min-w-0 items-center gap-3">
        <AgentLogo agent={logoFor(group.lead.agent.id)} size={28} builtInMark="sparkle" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.75">
          <button type="button" onClick={onOpen} className="truncate text-left text-sm font-semibold text-foreground outline-none hover:underline focus-visible:underline">
            {title}
          </button>
          <span className="truncate text-xs text-muted-foreground">
            {[group.lead.title, groupSummary(group.cards)].filter(Boolean).join(" · ")}
          </span>
        </div>
        <span className="flex w-35 shrink-0 items-center gap-1.25">
          <span className="flex h-4.5 items-center rounded-sm bg-agent-tint px-1.5 text-2xs font-medium text-agent-foreground">
            {group.cards.length} {group.cards.length === 1 ? "card" : "cards"}
          </span>
        </span>
        <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{timeAgo(group.at)}</span>
      </div>
      {selected ? (
        <div className="flex flex-col gap-2 pl-10">
          <ul aria-label={`Cards from the subagents ${leadAgent} started`} className="flex flex-col gap-2">
            {group.cards.map((card) => (
              <GroupCard key={card.id} card={card} viewerId={viewerId} logoFor={logoFor} deciding={deciding} onDecide={(decision, message) => onDecide(card, decision, message)} />
            ))}
          </ul>
          {pushes.length || merges.length ? (
            <div className="flex items-center justify-end gap-2">
              {pushes.length ? (
                <Button variant="outline" disabled={busy} onClick={() => onAllowAll(pushes)}>
                  <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.75} data-icon="inline-start" />
                  Allow all {pushes.length} pushes
                </Button>
              ) : null}
              {merges.length ? (
                <Button disabled={busy} onClick={() => onAllowAll(merges)}>
                  <HugeiconsIcon icon={GitMergeIcon} strokeWidth={1.75} data-icon="inline-start" />
                  Merge all {merges.length}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function AgentsGroupRowItem({ item, selected, onSelect, onOpen, onAnswered }: InboxRowProps<AgentsGroupRow>) {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });
  const logoFor = (agentId: string): AgentLogoProps["agent"] => agents.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
  const [deciding, setDeciding] = useState<Record<string, ApprovalDecision>>({});
  const settle = (ids: readonly string[]) =>
    setDeciding((current) => {
      const next = { ...current };
      for (const id of ids) delete next[id];
      return next;
    });
  const answer = async (cards: readonly Approval[], decision: ApprovalDecision, message?: string) => {
    setDeciding((current) => ({ ...current, ...Object.fromEntries(cards.map((card) => [card.id, decision])) }));
    // Each card is answered on its own, also under Allow all.
    const results = await Promise.allSettled(cards.map((card) => chatsApi.decideApproval(card.id, decision, message)));
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) toast.error(failed === cards.length ? "Couldn't answer" : `Couldn't answer ${failed} of ${cards.length}`);
    settle(cards.map((card) => card.id));
    await queryClient.invalidateQueries({ queryKey: chatKeys.allApprovals(workspace.id) });
    if (!failed && cards.length >= item.group.cards.length) onAnswered();
  };
  return (
    <AgentsGroupView
      group={item.group}
      selected={selected}
      viewerId={me.user.id}
      logoFor={logoFor}
      deciding={deciding}
      onSelect={onSelect}
      onOpen={onOpen}
      onDecide={(card, decision, message) => void answer([card], decision, message)}
      onAllowAll={(cards) => void answer(cards, "allow_once")}
    />
  );
}

/** Where a group leads: its lead's task, or its chat. */
function openGroup(row: AgentsGroupRow, _navigate: InboxNavigate, openItem: InboxOpenItem) {
  const lead = row.group.lead;
  if (lead.taskId) openItem({ kind: "task", id: lead.taskId, title: lead.title });
  else if (lead.chatId) openItem({ kind: "chat", chat: { id: lead.chatId } });
}

export const agentsInboxRows = defineInboxRows<AgentsGroupRow>({
  id: "agents",
  useRows: useAgentsGroupRows,
  Row: AgentsGroupRowItem,
  open: openGroup,
});

// A decision card selected in the Inbox's own list ---------------------------------------------

/** A decision card (`ask_person`, `ask_to_merge`) as the Inbox opens it: its own buttons, not Allow and Deny. */
export function InboxDecisionItem({
  itemKey,
  approval,
  agent,
  agentName,
  viewerId,
  deciding,
  onDecide,
}: {
  itemKey: string;
  approval: Approval;
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  deciding: ApprovalDecision | undefined;
  onDecide: (decision: ApprovalDecision, message?: string) => void;
}) {
  return (
    <div role="listitem" data-inbox-key={itemKey} aria-selected className="border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <DecisionCard approval={approval} agent={agent} agentName={agentName} viewerId={viewerId} deciding={deciding} onDecide={onDecide} />
    </div>
  );
}

// Merge all ----------------------------------------------------------------------------------------

export interface MergeAllRow extends InboxRow {
  cards: Approval[];
}

/** Several merge cards open at once, outside a lead's group: one row offers Merge all. */
function useMergeAllRows(options: InboxRowsOptions) {
  const { me, workspace } = useActiveWorkspace();
  const page = options.handled !== null;
  const pending = useQuery({ ...inboxApprovalsQuery(workspace.id, "pending"), enabled: page });
  const loose = (pending.data ?? []).filter((card) => !card.lead);
  const cards = page ? mergeAllCards(loose, me.user.id) : [];
  const newest = cards.reduce((at, card) => (card.createdAt > at ? card.createdAt : at), "");
  const needsYou: MergeAllRow[] = cards.length ? [{ key: "agents:merge-all", at: newest, cards }] : [];
  return { loaded: !page || pending.isSuccess || pending.isError, needsYou, handled: [] as MergeAllRow[] };
}

export function MergeAllView({ cards, selected, merging, onSelect, onMergeAll }: { cards: readonly Approval[]; selected: boolean; merging: boolean; onSelect: () => void; onMergeAll: () => void }) {
  return (
    <div
      role="listitem"
      data-inbox-key="agents:merge-all"
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      className={cn("flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none", selected ? "bg-muted" : "hover:bg-muted/60")}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-background">
        <HugeiconsIcon icon={GitMergeIcon} strokeWidth={1.75} aria-hidden className="size-4 text-foreground" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className="truncate text-sm font-semibold text-foreground">{cards.length} pull requests ready to merge</span>
        <span className="truncate text-xs text-muted-foreground">
          {cards
            .map((card) => {
              const input = card.input as { number?: unknown };
              return typeof input.number === "number" ? `#${input.number}` : card.title;
            })
            .join(", ")}
        </span>
      </div>
      <Button
        loading={merging}
        onClick={(event) => {
          event.stopPropagation();
          onMergeAll();
        }}
      >
        <HugeiconsIcon icon={GitMergeIcon} strokeWidth={1.75} data-icon="inline-start" />
        Merge all {cards.length}
      </Button>
    </div>
  );
}

function MergeAllRowItem({ item, selected, onSelect, onAnswered }: InboxRowProps<MergeAllRow>) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const [merging, setMerging] = useState(false);
  const mergeAll = async () => {
    setMerging(true);
    const results = await Promise.allSettled(item.cards.map((card) => chatsApi.decideApproval(card.id, "allow_once")));
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) toast.error(`Couldn't merge ${failed} of ${item.cards.length}`);
    setMerging(false);
    await queryClient.invalidateQueries({ queryKey: chatKeys.allApprovals(workspace.id) });
    if (!failed) onAnswered();
  };
  return <MergeAllView cards={item.cards} selected={selected} merging={merging} onSelect={onSelect} onMergeAll={() => void mergeAll()} />;
}

export const mergeAllInboxRows = defineInboxRows<MergeAllRow>({
  id: "agents-merge",
  useRows: useMergeAllRows,
  Row: MergeAllRowItem,
});
