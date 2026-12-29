import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { useEffect } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { filesStore } from "../files-store";

/**
 * A file that was just made here takes the cursor as its editor comes up, so that whoever made it
 * goes on typing. One that was there before never does, nor does a new one when the person has begun
 * to write somewhere else by then. `focus` is null until the editor can take it.
 */
export function useCursorWhenMade(nodeId: string, focus: (() => void) | null): void {
  const { workspace } = useActiveWorkspace();
  const ready = focus !== null;
  useEffect(() => {
    if (ready && filesStore(workspace.id).takeMade(nodeId) && !isEditableTarget(document.activeElement)) focus();
    // Once for each file, when its editor is there.
  }, [workspace.id, nodeId, ready]);
}
