import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf } from "@/lib/tree/tree-state";
import { at } from "@/lib/links";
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
      // Results are only what the person may open, so their titles may go in the address.
      if (target.to === "task") void navigate(at.task({ id: target.taskId, title: result.title }));
      else if (target.to === "chat") void navigate(at.chat({ id: target.chatId, title: result.title }));
      else {
        const reveal = ancestorsOf(tree, target.nodeId).map((ancestor) => ancestor.id);
        filesStore(workspace.id).openFile(target.nodeId, { reveal });
        void navigate(at.file(tree.nodes.get(target.nodeId) ?? { id: target.nodeId, name: result.title }));
      }
    },
    [navigate, tree, workspace.id],
  );
}
