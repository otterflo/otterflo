import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { authorLabel } from "@/lib/storage/authors";
import type { StorageClient } from "@/lib/storage/client";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import { versionsQuery } from "@/features/files/content";
import { refreshReviews } from "@/features/files/file-reviews";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { showsAgentEdit } from "@/features/files/review";
import { useFileActions } from "@/features/files/use-file-actions";
import type { DesignFiles } from "../model/design-files";
import { designReview, reviewedVersion, reviewSummary, rewindActions, type DesignReview, type ReviewInput } from "./review-state";

/*
 * Keep and Rewind for a design (contracts/design.md, "Keep and Rewind"; W106): the agent's new
 * and changed artboards since the person last reviewed each file. Reviews are stored on the
 * server (contracts/product-api.md, "File reviews"), and on this device as other files' are.
 */

interface FileReview {
  nodeId: string;
  version: number;
  decision: "kept" | "rewound";
}

const reviewsKey = (workspaceId: string, nodeIds: readonly string[]) => ["file-reviews", workspaceId, nodeIds.join(",")] as const;

export interface DesignReviewState {
  review: DesignReview;
  summary: string;
  /** Artboards with changes, in the panel's order, for the bar's arrows. */
  artboards: string[];
  /** Artboards the agent made and the person hasn't reviewed: their label says "New". */
  created: ReadonlySet<string>;
  /** Artboards the agent changed: a dot in the Artboards panel. */
  changed: ReadonlySet<string>;
  keep: () => Promise<void>;
  rewind: () => Promise<void>;
  keeping: boolean;
  rewinding: boolean;
}

export function useDesignReview(files: DesignFiles, order: readonly string[]): DesignReviewState | null {
  const { workspace, me } = useActiveWorkspace();
  const viewerId = me.user.id;
  const session = useWorkspaceStorage();
  const storage = session?.storage ?? null;
  const local = useFilesState(workspace.id).kept;
  const actions = useFileActions();
  const queryClient = useQueryClient();
  const [keeping, setKeeping] = useState(false);
  const [rewinding, setRewinding] = useState(false);

  // The design's files an agent wrote last: artboards and the manifest.
  const candidates = useMemo(() => {
    const all: Array<{ node: TreeNode; artboard: string | null }> = files.artboards.map((file) => ({ node: file.node, artboard: file.id }));
    if (files.manifest) all.push({ node: files.manifest, artboard: null });
    // Only what an agent did for this person: the bar's Keep and Rewind are theirs alone.
    return all.filter((file) => showsAgentEdit(file.node, local[file.node.id] ?? null, viewerId));
  }, [files, local, viewerId]);
  const nodeIds = useMemo(() => candidates.map((file) => file.node.id).sort(), [candidates]);

  const reviews = useQuery({
    queryKey: reviewsKey(workspace.id, nodeIds),
    queryFn: () => api.request<FileReview[]>("GET", `/v1/workspaces/${encodeURIComponent(workspace.id)}/file-reviews?nodeIds=${nodeIds.map(encodeURIComponent).join(",")}`),
    enabled: nodeIds.length > 0,
    staleTime: 30_000,
  });
  const versions = useQueries({
    queries: candidates.map((file) => ({
      ...versionsQuery(storage as StorageClient, workspace.id, file.node.id, file.node.version ?? null),
      enabled: storage !== null,
    })),
  });

  const review = useMemo(() => {
    const server = new Map((reviews.data ?? []).map((each) => [each.nodeId, each.version]));
    const inputs: ReviewInput[] = [];
    candidates.forEach((file, index) => {
      const list = versions[index]?.data;
      if (!list) return;
      inputs.push({ nodeId: file.node.id, artboard: file.artboard, versions: list, reviewed: reviewedVersion(server.get(file.node.id), local[file.node.id]) });
    });
    return designReview(inputs, viewerId);
    // `versions` is a new array every render; when its data changed is what matters.
  }, [candidates, reviews.data, local, viewerId, versions.map((each) => each.dataUpdatedAt).join(",")]);

  if (review.items.length === 0 || (reviews.isPending && nodeIds.length > 0)) return null;

  const record = (nodeId: string, body: Record<string, unknown>) =>
    api.request<FileReview>("PUT", `/v1/workspaces/${encodeURIComponent(workspace.id)}/file-reviews/${encodeURIComponent(nodeId)}`, body);
  const refresh = () => refreshReviews(queryClient, workspace.id);

  const store = filesStore(workspace.id);
  const byOrder = (artboard: string | null) => (artboard ? order.indexOf(artboard) : Number.MAX_SAFE_INTEGER);
  const withArtboards = review.items.filter((item) => item.artboard !== null).sort((a, b) => byOrder(a.artboard) - byOrder(b.artboard));

  return {
    review,
    summary: reviewSummary(review),
    artboards: withArtboards.map((item) => item.artboard!),
    created: new Set(withArtboards.filter((item) => item.changes.baseVersion === null).map((item) => item.artboard!)),
    changed: new Set(withArtboards.filter((item) => item.changes.baseVersion !== null).map((item) => item.artboard!)),
    keeping,
    rewinding,
    keep: async () => {
      setKeeping(true);
      try {
        for (const item of review.items) {
          store.keep(item.nodeId, item.changes.latestVersion);
          await record(item.nodeId, { version: item.changes.latestVersion, decision: "kept", agent: item.changes.agent }).catch(() => undefined);
        }
      } finally {
        setKeeping(false);
        refresh();
      }
    },
    rewind: async () => {
      setRewinding(true);
      const first = review.items[0]!.changes;
      const name = review.agent ? authorLabel({ name: first.userName, agent: review.agent, device: first.device }) : "the agent";
      let failed = 0;
      try {
        // One file at a time: a failure leaves the rest unreviewed, and they stay on the bar.
        for (const action of rewindActions(review)) {
          if (action.kind === "delete") {
            // Recorded first: once the file is gone, it can't be.
            await record(action.nodeId, { version: action.latest, decision: "rewound", agent: action.agent }).catch(() => undefined);
            store.keep(action.nodeId, action.latest);
            if (!(await actions.remove(action.nodeId))) {
              failed += 1;
              break;
            }
          } else {
            if (!(await actions.restore(action.nodeId, action.version))) {
              failed += 1;
              break;
            }
            store.keep(action.nodeId, action.latest);
            await record(action.nodeId, { version: action.latest, decision: "rewound", agent: action.agent, rewoundTo: action.version }).catch(() => undefined);
          }
        }
        if (failed === 0) toast(`Rewound ${name}'s changes`);
      } finally {
        setRewinding(false);
        refresh();
      }
    },
  };
}
