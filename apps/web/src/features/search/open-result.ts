import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { at } from "@/lib/links";
import { useOpenNode } from "@/features/files/open-node";
import type { SearchResult } from "./api";
import { resultTarget } from "./search-state";

/**
 * Opens a result, as ⌘K opens files: the workbench shows the file, its folders opened; a design
 * opens full width in Design (contracts/design.md, "Where a design opens").
 */
export function useOpenResult(): (result: SearchResult) => void {
  const navigate = useNavigate();
  const openNode = useOpenNode();
  return useCallback(
    (result: SearchResult) => {
      const target = resultTarget(result);
      if (!target) return;
      // Results are only what the person may open, so their titles may go in the address.
      if (target.to === "task") void navigate(at.task({ id: target.taskId, title: result.title }));
      else if (target.to === "chat") void navigate(at.chat({ id: target.chatId, title: result.title }));
      else openNode(target.nodeId, { name: result.title ?? undefined });
    },
    [navigate, openNode],
  );
}
