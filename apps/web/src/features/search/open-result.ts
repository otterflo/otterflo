import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf } from "@/lib/tree/tree-state";
import { filesStore } from "@/features/files/files-store";
import type { SearchResult } from "./api";
import { resultTarget } from "./search-state";

/** Opens a result, as ⌘K opens files: the workbench shows the file, its folders opened. */
export function useOpenResult(): (result: SearchResult) => void {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  return useCallback(
    (result: SearchResult) => {
      const target = resultTarget(result);
      if (!target) return;
      if (target.to === "task") void navigate({ to: "/tasks/$taskId", params: { taskId: target.taskId } });
      else if (target.to === "chat") void navigate({ to: "/chats/$chatId", params: { chatId: target.chatId } });
      else {
        const reveal = ancestorsOf(tree, target.nodeId).map((ancestor) => ancestor.id);
        filesStore(workspace.id).openFile(target.nodeId, { reveal });
        void navigate({ to: "/", search: { file: target.nodeId } });
      }
    },
    [navigate, tree, workspace.id],
  );
}
