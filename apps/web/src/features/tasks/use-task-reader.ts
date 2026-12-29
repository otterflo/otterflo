import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { approvalsQuery } from "./queries";
import { asksByTask, type TaskReader } from "./task-display";

/** Who is looking, with their open questions: what a card needs to say "Waiting for you". The Inbox reads the same questions. */
export function useTaskReader(workspaceId: string): TaskReader {
  const { me } = useActiveWorkspace();
  const approvals = useQuery(approvalsQuery(workspaceId));
  const id = me.user.id;
  return useMemo(() => ({ me: id, asks: asksByTask(approvals.data) }), [id, approvals.data]);
}
