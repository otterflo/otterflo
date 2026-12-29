import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useLastChangeRead, type LabeledChange } from "@/features/changes/use-last-change";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import { fileTextQuery } from "../content";
import type { TextHunk } from "../diff";

/** The changed lines as lines of `shown`, which is all of the file or its end. Null when it is neither. */
export function hunksShown(text: string, shown: string, hunks: readonly TextHunk[]): readonly TextHunk[] | null {
  if (shown === text) return hunks;
  const [whole, end] = [text.trimEnd(), shown.trimEnd()];
  if (!whole.endsWith(end)) return null;
  const above = whole.slice(0, whole.length - end.length);
  if (above && !above.endsWith("\n")) return null;
  const hidden = above.split("\n").length - 1;
  return hunks.flatMap((hunk) => {
    const first = Math.max(1, hunk.start - hidden);
    const last = hunk.start + Math.max(hunk.lines, 1) - 1 - hidden;
    return last < 1 ? [] : [{ ...hunk, start: first, lines: hunk.lines && last - first + 1 }];
  });
}

/**
 * What changed last in a file, on the text that is shown of it: the whole file, or a page without its
 * properties (a task's description, a skill). Null when there is nothing to mark, and while the words
 * shown are others than the ones that were compared (a draft). Undefined while a newer change is
 * being looked up: what is marked stays where it is until then.
 */
export function useShownChange(node: TreeNode, shown: string): LabeledChange | null | undefined {
  const { change, isReading } = useLastChangeRead(node);
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const { data } = useQuery({
    ...fileTextQuery(session?.storage as StorageClient, workspace.id, node.id, change?.version ?? null),
    enabled: session !== null && change !== null,
  });
  const text = change ? data?.text : undefined;
  return useMemo(() => {
    if (!change) return isReading ? undefined : null;
    if (text === undefined) return undefined;
    const hunks = hunksShown(text, shown, change.hunks);
    return hunks && (hunks === change.hunks ? change : { ...change, hunks });
  }, [change, isReading, text, shown]);
}
