import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeNode } from "@/lib/tree/tree-state";
import { fileTextQuery, sheetRowsQuery, versionsQuery } from "../content";
import { fileReviewsQuery, reviewedVersion } from "../file-reviews";
import { diffSheet, diffTextHunks, type SheetChanges, type TextHunk } from "../diff";
import { isSheetKind, type FileKind } from "../file-kinds";
import { othersSeeChanges, pendingAgentChanges, recentForOthers, showsAgentEdit, type AgentChanges } from "../review";

export interface AgentReview {
  changes: AgentChanges;
  /** For text: the agent's changed regions in the newest version. */
  hunks: readonly TextHunk[];
  /** For sheets: the agent's changed cells in the newest version. */
  sheet: SheetChanges | null;
  /** The number on the Keep bar. */
  count: number;
  /**
   * The viewer is the person the agent worked for: Keep and Rewind are theirs. False only with
   * `{ others: true }`, for anyone else, who sees the marks (a page's as suggestions) but no Keep or Rewind.
   */
  mine: boolean;
}

/**
 * The agent's changes to a file, waiting for Keep or Rewind (W05), with what changed since the
 * version before them. Null when there is nothing to review: for anyone but the person the agent
 * worked for (the run's person: others see who changed it, never Keep or Rewind), and for changes
 * they already kept or rewound, on this device (`keptVersion`) or any other (their file reviews).
 *
 * With `{ others: true }` (pages and sheets), anyone else gets the review too, with `mine` false: they
 * see the marks, never Keep or Rewind, for a day after the agent's newest change (`othersSeeChanges`:
 * file reviews are each person's own, so they can't see a Keep).
 */
export function useAgentReview(
  storage: StorageClient | null,
  workspaceId: string,
  node: TreeNode | undefined,
  kind: FileKind,
  keptVersion: number | null,
  options: { others?: boolean } = {},
): AgentReview | null {
  const { me } = useActiveWorkspace();
  const viewerId = me.user.id;
  // Whose changes count: only the viewer's agents', or anyone's (`others`).
  const forViewer = options.others ? undefined : viewerId;
  const nodeId = node?.id ?? "";
  const latest = node?.version ?? null;
  // Someone else's agent changes: only a recent one is worth loading the history for.
  const pending = Boolean(
    storage && node && showsAgentEdit(node, keptVersion, forViewer) && (node.updatedBy.userId === viewerId || recentForOthers(node.updatedAt, Date.now())),
  );

  // A Keep or Rewind on another device counts too: the server's record of this file.
  const records = useQuery({ ...fileReviewsQuery(workspaceId, nodeId ? [nodeId] : []), enabled: pending });
  const reviewed = reviewedVersion(records.data?.find((record) => record.nodeId === nodeId)?.version, keptVersion);
  const recordsIn = !pending || records.isFetched;

  const versions = useQuery({
    ...versionsQuery(storage as StorageClient, workspaceId, nodeId, latest),
    enabled: pending,
  });
  const changes = useMemo(() => {
    const found = pending && recordsIn && versions.data ? pendingAgentChanges(versions.data, reviewed, forViewer) : null;
    // Someone else's agent changes: marked for a day, then not.
    return found && (found.userId === viewerId || othersSeeChanges(found, Date.now())) ? found : null;
  }, [pending, recordsIn, versions.data, reviewed, forViewer, viewerId]);

  const textKind = kind === "markdown" || kind === "text";
  const sheetKind = isSheetKind(kind);
  const base = changes?.baseVersion ?? null;
  const newest = changes?.latestVersion ?? null;

  const baseText = useQuery({
    ...fileTextQuery(storage as StorageClient, workspaceId, nodeId, base),
    enabled: Boolean(changes) && textKind && base !== null,
  });
  const newestText = useQuery({
    ...fileTextQuery(storage as StorageClient, workspaceId, nodeId, newest),
    enabled: Boolean(changes) && textKind && newest !== null,
  });
  const baseRows = useQuery({
    ...sheetRowsQuery(storage as StorageClient, workspaceId, nodeId, base, kind),
    enabled: Boolean(changes) && sheetKind && base !== null,
  });
  const newestRows = useQuery({
    ...sheetRowsQuery(storage as StorageClient, workspaceId, nodeId, newest, kind),
    enabled: Boolean(changes) && sheetKind && newest !== null,
  });

  return useMemo(() => {
    if (!changes) return null;
    const mine = changes.userId === viewerId;
    if (textKind) {
      const before = base === null ? "" : baseText.data?.text;
      const after = newestText.data?.text;
      if (before === undefined || after === undefined) return null;
      const hunks = diffTextHunks(before, after);
      return { changes, hunks, sheet: null, count: Math.max(hunks.length, 1), mine };
    }
    if (sheetKind) {
      const before = base === null ? [] : baseRows.data;
      const after = newestRows.data;
      if (!before || !after) return null;
      const sheet = diffSheet(before, after);
      return { changes, hunks: [], sheet, count: Math.max(sheet.count, 1), mine };
    }
    return { changes, hunks: [], sheet: null, count: 1, mine };
  }, [changes, viewerId, textKind, sheetKind, base, baseText.data, newestText.data, baseRows.data, newestRows.data]);
}
