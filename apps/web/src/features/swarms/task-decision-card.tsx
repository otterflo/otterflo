import { useState } from "react";
import { parseApproval, type ApprovalDecision } from "@/features/chats/run-types";
import { useAnswerApproval } from "@/features/tasks/queries";
import { DecisionCard, isReadableDecision } from "./decision-card";

/*
 * A decision card in a task's activity (tasks/task-activity.tsx): the same card a chat shows, its
 * answer sent as the task's approvals are (`POST /v1/approvals/:id`, the choice as its message).
 */

/** Whether a task run's card is a decision card this screen can draw. */
export function isTaskDecision(approval: unknown): boolean {
  const card = parseApproval(approval);
  return Boolean(card && isReadableDecision(card));
}

export function TaskDecisionCard({ approval, agent, agentName, viewerId, workspaceId }: { approval: unknown; agent: { id: string } | null; agentName: string; viewerId: string; workspaceId: string }) {
  const answer = useAnswerApproval(workspaceId);
  const [sent, setSent] = useState<ApprovalDecision | undefined>(undefined);
  const card = parseApproval(approval);
  if (!card) return null;
  const decide = (decision: ApprovalDecision, message?: string) => {
    setSent(decision);
    answer.mutate({ approvalId: card.id, decision, message }, { onError: () => setSent(undefined) });
  };
  return <DecisionCard approval={card} agent={agent} agentName={agentName} viewerId={viewerId} deciding={sent} onDecide={decide} />;
}
