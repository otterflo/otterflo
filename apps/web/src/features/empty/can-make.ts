import { useCallback } from "react";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";

/**
 * Whether an agent this person asks can make something in a folder, or without one in any team folder. It
 * works with their access, so where they can only read, what they could ask it to make would come to nothing.
 */
export function useCanMake(): (folderId?: string | null) => boolean {
  const canWrite = useCanWrite();
  const tree = useTreeState();
  const { order } = useTeamsByRoot();
  return useCallback(
    (folderId) => (folderId ? canWrite(getNode(tree, folderId)?.rootId ?? folderId, folderId) : order.some((rootId) => canWrite(rootId))),
    [canWrite, tree, order],
  );
}
