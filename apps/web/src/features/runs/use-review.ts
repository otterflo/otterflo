import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { versionsQuery } from "@/features/files/content";
import { fileReviewKeys, fileReviewsQuery, recordFileReviews, refreshReviews, reviewedVersion } from "@/features/files/file-reviews";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { nodeDelta } from "@/features/files/tree-ops";
import { useFileActions } from "@/features/files/use-file-actions";
import { keepAllFiles, rewindAllFiles, type ReviewDeps } from "./review-actions";
import { groupReviewFiles, reviewCandidates, reviewFiles, runWaits, type ReviewFile, type ReviewGroup } from "./to-review";

/*
 * To review, live: the files an agent changed for the signed-in person that wait for their Keep or
 * Rewind, from the tree (which the change feed keeps current), this device's Keep and the server's
 * file reviews. And the Keep all / Rewind all that act on them.
 */

export interface ToReview {
  files: ReviewFile[];
  groups: ReviewGroup[];
  /** The group a file's changes belong to: the same run, or the same agent without one. */
  groupOf: (nodeId: string) => ReviewGroup | null;
  /** The files one run changed that wait for the person. */
  ofRun: (runId: string) => ReviewFile[];
  /**
   * The tree is loaded and the server's file reviews are in: until then `waits` can't say a run
   * has nothing left, so screens keep what the API said.
   */
  ready: boolean;
  /** Whether anything of the run still waits for the person (`runWaits`). */
  waits: (runId: string, agentId: string | null) => boolean;
}

export function useToReview(): ToReview {
  const { workspace, me } = useActiveWorkspace();
  const tree = useTreeState();
  const kept = useFilesState(workspace.id).kept;
  const viewerId = me.user.id;
  // Ask the server only about files this device hasn't kept: a Keep elsewhere counts too.
  const candidates = useMemo(() => reviewCandidates(tree, viewerId, (nodeId) => kept[nodeId] ?? null), [tree, viewerId, kept]);
  const server = useQuery(fileReviewsQuery(workspace.id, candidates));
  const serverIn = candidates.length === 0 || server.isFetched;
  return useMemo(() => {
    const byNode = new Map((server.data ?? []).map((review) => [review.nodeId, review.version]));
    const files = reviewFiles(tree, viewerId, (nodeId) => reviewedVersion(byNode.get(nodeId), kept[nodeId]));
    const groups = groupReviewFiles(files);
    const groupByNode = new Map<string, ReviewGroup>();
    for (const group of groups) for (const file of group.files) groupByNode.set(file.nodeId, group);
    return {
      files,
      groups,
      groupOf: (nodeId: string) => groupByNode.get(nodeId) ?? null,
      ofRun: (runId: string) => groups.find((group) => group.runId === runId)?.files ?? [],
      ready: tree.loaded && serverIn,
      waits: (runId: string, agentId: string | null) => runWaits(files, runId, agentId),
    };
  }, [tree, viewerId, kept, server.data, serverIn]);
}

/** Keep all and Rewind all on the files given, with this workspace's storage and file actions. */
export function useReviewActions() {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const actions = useFileActions();
  const queryClient = useQueryClient();
  const kept = useFilesState(workspace.id).kept;

  return useMemo(() => {
    const store = filesStore(workspace.id);
    const refresh = () => refreshReviews(queryClient, workspace.id);
    const deps: ReviewDeps = {
      keepMany: (entries) => store.keepMany(entries),
      record: async (records) => {
        await recordFileReviews(workspace.id, records);
        refresh();
      },
      versions: async (nodeId) => {
        if (!session) return [];
        const node = session.tree.getState().nodes.get(nodeId);
        return queryClient.fetchQuery(versionsQuery(session.storage, workspace.id, nodeId, node?.version ?? null));
      },
      // The server's record counts too: what Rewind restores is the version before the unreviewed ones.
      reviewed: (nodeId) => {
        const records = queryClient.getQueriesData<Array<{ nodeId: string; version: number }>>({ queryKey: fileReviewKeys.all(workspace.id) });
        const server = Math.max(0, ...records.flatMap(([, data]) => (data ?? []).filter((each) => each.nodeId === nodeId).map((each) => each.version)));
        return reviewedVersion(server || null, kept[nodeId]);
      },
      restore: (nodeId, version) => actions.restore(nodeId, version),
      remove: (nodeId) => actions.remove(nodeId),
      read: async (nodeId) => {
        if (!session) throw new Error("No storage");
        const content = await session.storage.getContent(nodeId);
        return { blob: content.blob, mediaType: content.mediaType };
      },
      recreate: async ({ parentId, name, blob, mediaType }) => {
        if (!session) return false;
        try {
          const created = await session.storage.createFile({ parentId, name, body: blob, ...(mediaType ? { mediaType } : {}) });
          const delta = nodeDelta(session.tree.getState(), created.node);
          if (delta) session.tree.load(delta);
          return true;
        } catch (error) {
          toast.error(`Couldn't bring back “${name}”`, { description: error instanceof Error ? error.message : undefined });
          return false;
        }
      },
    };

    /** Keep all: marks every file kept at once. Rewind all: asks once before it deletes files, then one toast with Undo. */
    const keep = (files: readonly ReviewFile[]) => keepAllFiles(files, deps, toast);
    const rewind = (files: readonly ReviewFile[]) => rewindAllFiles(files, deps, toast);

    return { keepAll: keep, rewindAll: rewind };
  }, [workspace.id, session, actions, queryClient, kept]);
}
