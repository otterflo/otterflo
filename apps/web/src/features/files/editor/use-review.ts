import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeNode } from "@/lib/tree/tree-state";
import { fileTextQuery, sheetRowsQuery, versionsQuery } from "../content";
import { fileReviewsQuery, reviewedVersion } from "../file-reviews";
import { diffSheet, diffTextHunks, type SheetChanges, type TextHunk } from "../diff";
import { isSheetKind, type FileKind } from "../file-kinds";
import { pendingAgentChanges, showsAgentEdit, type AgentChanges } from "../review";

export interface AgentReview {
  changes: AgentChanges;
  /** For text: the agent's changed regions in the newest version. */
  hunks: readonly TextHunk[];
  /** For sheets: the agent's changed cells in the newest version. */
  sheet: SheetChanges | null;
  /** The number on the Keep bar. */
  count: number;
}

/**
 * The agent's changes to a file, waiting for Keep or Rewind (W05), with what changed since the
 * version before them. Null when there is nothing to review: for anyone but the person the agent
 * worked for (the run's person: others see who changed it, never Keep or Rewind), and for changes
 * they already kept or rewound, on this device (`keptVersion`) or any other (their file reviews).
 */
export function useAgentReview(
  storage: StorageClient | null,
  workspaceId: string,
  node: TreeNode | undefined,
  kind: FileKind,
  keptVersion: number | null,
): AgentReview | null {
  const { me } = useActiveWorkspace();
  const viewerId = me.user.id;
  const nodeId = node?.id ?? "";
  const latest = node?.version ?? null;
  const pending = Boolean(storage && node && showsAgentEdit(node, keptVersion, viewerId));

  // A Keep or Rewind on another device counts too: the server's record of this file.
  const records = useQuery({ ...fileReviewsQuery(workspaceId, nodeId ? [nodeId] : []), enabled: pending });
  const reviewed = reviewedVersion(records.data?.find((record) => record.nodeId === nodeId)?.version, keptVersion);
  const recordsIn = !pending || records.isFetched;

  const versions = useQuery({
    ...versionsQuery(storage as StorageClient, workspaceId, nodeId, latest),
    enabled: pending,
  });
  const changes = useMemo(
    () => (pending && recordsIn && versions.data ? pendingAgentChanges(versions.data, reviewed, viewerId) : null),
    [pending, recordsIn, versions.data, reviewed, viewerId],
  );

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
    if (textKind) {
      const before = base === null ? "" : baseText.data?.text;
      const after = newestText.data?.text;
      if (before === undefined || after === undefined) return null;
      const hunks = diffTextHunks(before, after);
      return { changes, hunks, sheet: null, count: Math.max(hunks.length, 1) };
    }
    if (sheetKind) {
      const before = base === null ? [] : baseRows.data;
      const after = newestRows.data;
      if (!before || !after) return null;
      const sheet = diffSheet(before, after);
      return { changes, hunks: [], sheet, count: Math.max(sheet.count, 1) };
    }
    return { changes, hunks: [], sheet: null, count: 1 };
  }, [changes, textKind, sheetKind, base, baseText.data, newestText.data, baseRows.data, newestRows.data]);
}
