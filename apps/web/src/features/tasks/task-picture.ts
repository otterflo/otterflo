import { artboardNodes } from "@/features/design/model/design-files";
import { previewSourceOf } from "@/features/design/kinds/preview-picture";
import { nodeAtPath, type TreeState } from "@/lib/tree/tree-state";
import type { TaskSummary } from "./types";

/**
 * The design a task's card shows, by its folder's id: the one the task names itself, then those linked to
 * it, in order. Only one in the person's own tree that has something to draw, or none.
 */
export function pictureOf(task: Pick<TaskSummary, "design" | "designs">, tree: TreeState): string | null {
  const named = task.design ? nodeAtPath(tree, task.design)?.id : undefined;
  const ids = [...(named ? [named] : []), ...(task.designs ?? [])];
  return ids.find((id) => tree.nodes.has(id) && (artboardNodes(tree, id).length > 0 || previewSourceOf(tree, id) !== null)) ?? null;
}
