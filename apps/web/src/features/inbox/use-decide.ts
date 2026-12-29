import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { chatKeys, chatsApi } from "@/features/chats/api";
import { errorText } from "@/features/chats/format";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import { useRunsStore } from "@/features/chats/use-runs";
import { goingOutWith } from "@/features/plugins/format";
import { approvalKey } from "./approval-query";
import { sayWhenOut } from "./outcome-toast";

export interface AnswerMore {
  message?: string;
  /** A write's calls as the person changed them, null for one that doesn't go out. Left out: as they were asked. */
  inputs?: Array<Record<string, unknown> | null>;
  /** A plan's Cancel, which ends the run. */
  cancel?: boolean;
}

/**
 * Answers a card, wherever one stands on a page: the Inbox, its page of its own, or one of several in
 * a group. A card is answered once, however often and fast its button is pressed. An answer the server
 * refuses says why, and the card is read again: somebody else may have answered it, or a newer one took
 * its place. After a yes to something that goes out it says when it did (./outcome-toast.ts).
 */
export function useDecide() {
  const client = useQueryClient();
  const runs = useRunsStore();
  const { workspace } = useActiveWorkspace();
  const [deciding, setDeciding] = useState<Readonly<Record<string, ApprovalDecision>>>({});
  const going = useRef(new Set<string>());

  /** `quiet`: several are answered at once, and who asked for that says how it went. */
  const decide = useCallback(
    async (approval: Approval, decision: ApprovalDecision, { message, inputs, cancel }: AnswerMore = {}, { quiet = false } = {}): Promise<boolean> => {
      const { id, plugin } = approval;
      if (going.current.has(id)) return false;
      going.current.add(id);
      setDeciding((previous) => ({ ...previous, [id]: decision }));
      try {
        const answered = await chatsApi.decideApproval(id, decision, message, inputs, { cancel });
        client.setQueryData(approvalKey(id), answered);
        // A run that is over takes no events, so a chat that shows this card hears of its answer from here.
        runs.answered(answered, answered.requestedFor);
        if (plugin && decision !== "deny") void sayWhenOut(answered, plugin, goingOutWith(plugin, inputs ?? plugin.inputs));
        return true;
      } catch (error) {
        if (!quiet) toast.error("Couldn't answer", { description: errorText(error) });
        void client.invalidateQueries({ queryKey: approvalKey(id) });
        return false;
      } finally {
        going.current.delete(id);
        setDeciding((previous) => {
          const { [id]: _answered, ...others } = previous;
          return others;
        });
        // What waits and what was answered alike. The list of what waits shares its key with the count.
        void client.invalidateQueries({ queryKey: chatKeys.allApprovals(workspace.id) });
      }
    },
    [client, runs, workspace.id],
  );
  return { deciding, decide };
}
