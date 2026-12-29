import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApprovalCard, ApprovalOutcomeRow, HiddenApprovalCard, HiddenApprovalRow } from "@/features/chats/approval-card";
import { timeLeft } from "@/features/chats/format";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import { useNow } from "@/features/chats/use-now";
import { isGitPush } from "@/features/github/push-body";
import { TaskGitPushCard } from "@/features/github/task-code";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { useAnswerApproval } from "./queries";
import type { RunView } from "./run-events";
import type { Run } from "./types";

/*
 * What a task's agent asks, on the task's page: the cards a chat has for the same questions, with their
 * answers for the person they wait for and in gray for whom they wait for everybody else.
 */

type Answer = (decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) => void;

export function RunCards({ cards, run, view, me, workspaceId, taskId }: { cards: readonly Approval[]; run: Run; view: RunView | null; me: string; workspaceId: string; taskId: string }) {
  const answer = useAnswerApproval(workspaceId);
  // The answer to each card that is on its way. It stays until the card goes: an answer that failed comes back.
  const [sent, setSent] = useState<Readonly<Record<string, ApprovalDecision>>>({});
  /** The card whose reason for a no is being written. */
  const [denying, setDenying] = useState<string | null>(null);
  const agents = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const agent = agents.data?.find((entry) => entry.id === run.agent.id) ?? { id: run.agent.id };
  const tree = useTreeState();
  const opener = useOpenItem();
  const openPath = (path: string) => {
    const node = nodeAtPath(tree, path);
    if (node) opener.openNode(node.id);
  };

  const answerTo =
    ({ id }: Approval): Answer =>
    (decision, message, inputs, options) => {
      setSent((all) => ({ ...all, [id]: decision }));
      answer.mutateAsync({ approvalId: id, decision, message, inputs, cancel: options?.cancel }).then(
        () => setDenying((open) => (open === id ? null : open)),
        // It said so already.
        () => setSent(({ [id]: _failed, ...rest }) => rest),
      );
    };

  return (
    <>
      {cards.map((card) => {
        const push = isGitPush(card.tool) && card.requestedFor.userId === me ? view?.approvals.find((raw) => raw.id === card.id) : undefined;
        if (push) return <TaskGitPushCard key={card.id} approval={push} run={run} workspaceId={workspaceId} taskId={taskId} />;
        return (
          <RunCard
            key={card.id}
            card={card}
            run={run}
            agent={agent}
            me={me}
            deciding={sent[card.id]}
            denying={denying === card.id}
            onDenyingChange={(open) => setDenying(open ? card.id : null)}
            onDecide={answerTo(card)}
            openPath={openPath}
          />
        );
      })}
    </>
  );
}

function RunCard({
  card,
  run,
  agent,
  me,
  openPath,
  ...answer
}: {
  card: Approval;
  run: Run;
  agent: AgentLogoProps["agent"];
  me: string;
  deciding: ApprovalDecision | undefined;
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: Answer;
  openPath: (path: string) => void;
}) {
  const now = useNow(1_000, Boolean(card.expiresAt));
  const asks = { approval: card, viewerId: me, by: null };
  if (card.expiresAt && timeLeft(card.expiresAt, now) === null) return card.hidden ? <HiddenApprovalRow {...asks} expired /> : <ApprovalOutcomeRow {...asks} expired />;
  const agentName = agentDisplayName(run.agent);
  if (card.hidden) return card.requestedFor.userId === me ? <HiddenApprovalCard approval={card} agentName={agentName} {...answer} /> : <HiddenApprovalRow {...asks} />;
  return <ApprovalCard approval={card} run={run} agent={agent} agentName={agentName} viewerId={me} openPath={openPath} {...answer} />;
}
