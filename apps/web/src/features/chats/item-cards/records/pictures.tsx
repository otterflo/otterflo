import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { StorageClient } from "@/lib/storage/client";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeNode, TreeState } from "@/lib/tree/tree-state";
import { DesignCover } from "@/features/design/preview/design-cover";
import { fileBlobQuery, useObjectUrl } from "@/features/files/content";
import { blobPreview } from "@/features/files/preview";

/*
 * Pictures in record rows and panels: an image file, and a design's cover (its first artboard, or a
 * CAD model's or circuit board's preview.png), read through the storage service as Files Home's
 * cards read them, with the same queries. Without storage (a gallery, a test) and while one loads,
 * `fallback` shows. An <img> never runs scripts, whatever the file holds.
 */

/** The workspace's storage, or null outside a workspace's session. */
export function useRecordStorage(): StorageClient | null {
  return useWorkspaceStorage()?.storage ?? null;
}

/** An image file, filling its frame. */
export function NodeImage({ node, workspaceId, fallback = null }: { node: Pick<TreeNode, "id" | "name" | "version">; workspaceId: string; fallback?: ReactNode }) {
  const storage = useRecordStorage();
  if (!storage) return <>{fallback}</>;
  return <StoredImage storage={storage} node={node} workspaceId={workspaceId} fallback={fallback} />;
}

function StoredImage({ storage, node, workspaceId, fallback }: { storage: StorageClient; node: Pick<TreeNode, "id" | "name" | "version">; workspaceId: string; fallback: ReactNode }) {
  const content = useQuery({ ...fileBlobQuery(storage, workspaceId, node.id, node.version ?? null), retry: false });
  const preview = content.data ? blobPreview(node.name, content.data) : null;
  const url = useObjectUrl(preview?.kind === "image" ? preview.blob : null);
  return url ? <img src={url} alt="" draggable={false} className="size-full object-cover" /> : <>{fallback}</>;
}

/** A design's cover, as Home's cards draw it. `fills`: its top takes the whole frame, whatever its shape. */
export function DesignImage({ designId, workspaceId, tree, fallback = null, fills = false }: { designId: string; workspaceId: string; tree: TreeState; fallback?: ReactNode; fills?: boolean }) {
  const storage = useRecordStorage();
  if (!storage) return <>{fallback}</>;
  return <DesignCover storage={storage} workspaceId={workspaceId} state={tree} folderId={designId} fallback={fallback} fit={fills ? "fill" : "contain"} />;
}
