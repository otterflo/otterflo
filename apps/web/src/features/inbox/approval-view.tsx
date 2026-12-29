import { useQuery } from "@tanstack/react-query";
import type { AgentLogoProps } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { atTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { approvalLabel, toolName } from "@/features/chats/approval-text";
import type { Approval } from "@/features/chats/run-types";
import { shownWhole } from "@/features/plugins/card-calls";
import { decisionSettled } from "@/features/swarms/decision-card";
import { AgentCard } from "./agent-card";
import { approvalQuery, useRanOut } from "./approval-query";
import type { ApprovalRow } from "./approval-rows";
import { AsCardPage } from "./card-page";
import { agentNameOf, approvalEnding, approvalTitle } from "./item-line";
import { ItemBody, ItemFooter, ItemSheet, ItemStateProvider, useItemState, type ItemEnd } from "./item-page";
import { Aside } from "./item-parts";
import { ItemLoading } from "./lazy-view";
import type { InboxViewProps } from "./rows";
import { useDecide } from "./use-decide";

/*
 * An agent's card, filling the page. It is read by its id, so what stands here is what the answer goes
 * to, and it stays when it was answered somewhere else or ran out: then it says how it ended.
 */

export function ApprovalView({ item, line, onAnswered }: InboxViewProps<ApprovalRow>) {
  const read = useQuery(approvalQuery(item.approval.id));
  const approval = newer(read.data, item.approval);
  // A long write may be all there only when it is asked for by itself.
  if (read.isLoading && approval.plugin && !shownWhole(approval.plugin)) return <ItemLoading title={line.title} />;
  return <ApprovalPageCard approval={approval} agent={item.agent} gone={read.data === null} onAnswered={onAnswered} />;
}

/** An answer is the last thing that happens to a card, so of two readings the one that has it is the newer. */
const newer = (read: Approval | null | undefined, listed: Approval): Approval => (read && !(read.status === "pending" && listed.status !== "pending") ? read : listed);

/** The card as a page, waiting or over. */
export function ApprovalPageCard({
  approval,
  agent,
  gone = false,
  then,
  onAnswered,
}: {
  approval: Approval;
  agent: AgentLogoProps["agent"];
  /** The server has no such card for this person anymore. */
  gone?: boolean;
  /** Where to go once it is answered. */
  then?: string;
  onAnswered?: () => void;
}) {
  const { me } = useActiveWorkspace();
  const state = useItemState();
  const now = useNow();
  const ranOut = useRanOut(approval);
  const answers = useDecide();
  // What it is itself says so, not whether a list has it still.
  const ended = endOf({ approval, gone, ranOut, viewerId: me.user.id, now });
  const end = ended && then ? { ...ended, then } : ended;
  const title = approval.plan || toolName(approval.tool) === "create_routine" ? approvalTitle(approval) : undefined;
  return (
    <ItemStateProvider value={{ ...state, end }}>
      {end && approval.hidden ? (
        <ItemBody title={approvalLabel(approval)}>
          <ItemSheet>
            <Aside>You can't see what it asked.</Aside>
            <ItemFooter />
          </ItemSheet>
        </ItemBody>
      ) : (
        <AsCardPage approval={approval} agentName={agentNameOf(approval)} title={title}>
          {/* Over, it is drawn as it was asked, for nobody to answer: how it ended stands where its answers were. */}
          <AgentCard approval={end ? asAsked(approval) : approval} viewerId={end ? "" : undefined} agent={agent} onAnswered={onAnswered} {...answers} />
        </AsCardPage>
      )}
    </ItemStateProvider>
  );
}

/** How it ended, or null while it waits. */
export function endOf({ approval, gone, ranOut, viewerId, now }: { approval: Approval; gone: boolean; ranOut: boolean; viewerId: string; now: Date }): ItemEnd | null {
  if (approval.status === "pending" && !ranOut) {
    if (gone) return { words: "This isn't waiting anymore" };
    // Its pull request was merged or closed elsewhere.
    if (!decisionSettled(approval)) return null;
  }
  const { words, at, note, tone } = approvalEnding(ranOut ? { ...approval, status: "expired" } : approval, viewerId);
  return { words: [words, at && atTime(at, now)].filter(Boolean).join(" "), note, tone };
}

function asAsked(approval: Approval): Approval {
  const pull = approval.pullRequest;
  return {
    ...approval,
    status: "pending",
    expiresAt: null,
    ...(pull && typeof pull === "object" ? { pullRequest: { ...pull, state: "open", blocked: null } } : {}),
  };
}
