import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import type { AgentLogoProps } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { ApprovalCard, HiddenApprovalCard } from "@/features/chats/approval-card";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import { agentNameOf } from "./item-line";
import type { AnswerMore, useDecide } from "./use-decide";

/**
 * An agent's card outside its chat, its answers wired to the server: the open item (./approval-view.tsx),
 * or one of several a lead's agents ask (features/swarms/inbox-view.tsx). The card is the chat's own.
 */
export function AgentCard({
  approval,
  agent,
  viewerId,
  deciding,
  decide,
  onAnswered,
}: {
  approval: Approval;
  agent: AgentLogoProps["agent"];
  /** Left out: the person signed in. */
  viewerId?: string;
  onAnswered?: () => void;
} & Pick<ReturnType<typeof useDecide>, "deciding" | "decide">) {
  const { me } = useActiveWorkspace();
  const [denying, setDenying] = useState(false);
  const openPath = useOpenPath();
  const answer = async (decision: ApprovalDecision, more: AnswerMore) => {
    if (!(await decide(approval, decision, more))) return;
    setDenying(false);
    onAnswered?.();
  };
  const card = { approval, agentName: agentNameOf(approval), deciding: deciding[approval.id], denying, onDenyingChange: setDenying };
  if (approval.hidden) return <HiddenApprovalCard {...card} onDecide={(decision, message) => void answer(decision, { message })} />;
  return (
    <ApprovalCard
      {...card}
      run={approval.run}
      agent={agent}
      viewerId={viewerId ?? me.user.id}
      onDecide={(decision, message, inputs, options) => void answer(decision, { message, inputs, cancel: options?.cancel })}
      openPath={openPath}
    />
  );
}

/** Opens a picture a question shows, where it opens from here. */
function useOpenPath(): (path: string) => void {
  const tree = useTreeState();
  const opener = useOpenItem();
  return (path) => {
    const node = nodeAtPath(tree, path);
    if (node) opener.openNode(node.id);
    else toast("That file isn't in the workspace anymore.");
  };
}
