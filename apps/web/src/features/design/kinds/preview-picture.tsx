import { useMemo, useState, type ReactNode } from "react";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeState } from "@/lib/tree/tree-state";
import { useBlobUrls, type BlobSource } from "../model/use-blob-urls";
import { MAX_PREVIEW_BYTES, PREVIEW_FILE, previewNodeOf } from "./preview-refresh";

/*
 * A CAD model's or circuit board's picture on its card (contracts: CAD and PCB designers,
 * "Addendum: previews"): preview.png, read with the storage token and shown by a `blob:` URL as a
 * design's assets are (../model/use-blob-urls.ts), never by its address. It sits object-contain
 * and centered on the card's own gray plate, which shows through its transparent background in
 * light and charcoal. The kind's mark stands in while it loads, when there is none, and when it
 * can't be shown; a newer version takes its place once it has loaded, as the tree follows storage.
 */

/** Where a picture is read from: the workspace's storage (null: the mark only) and its tree. */
export interface PictureSource {
  storage: StorageClient | null;
  workspaceId: string;
  state: TreeState;
}

/** preview.png at a design's top as a card reads it; null when there is none, or it is too big to be one of ours. */
export function previewSourceOf(state: TreeState, designId: string): BlobSource | null {
  const node = previewNodeOf(state, designId);
  if (!node || (node.size ?? 0) > MAX_PREVIEW_BYTES) return null;
  return { key: PREVIEW_FILE, nodeId: node.id, version: node.version ?? null };
}

/** What a card shows: the picture once it has a URL that hasn't failed to load, else the mark. */
export function coverOf(url: string | null, failed: string | null): "picture" | "mark" {
  return url && url !== failed ? "picture" : "mark";
}

/** The picture filling the plate, object-contain (it keeps its ratio, centered); `fallback` without one. */
export function PreviewPicture({ url, fallback, onError }: { url: string | null; fallback: ReactNode; onError?: () => void }) {
  if (!url) return <>{fallback}</>;
  // An <img> never runs scripts, whatever the file holds.
  return <img src={url} alt="" draggable={false} onError={onError} data-design-preview="" className="size-full min-h-0 min-w-0 object-contain" />;
}

/** A design's preview.png on its card's plate; `fallback`, the kind's mark, while it loads and when there's none. */
export function DesignPicture({ source, designId, fallback }: { source: PictureSource; designId: string; fallback: ReactNode }) {
  const preview = previewSourceOf(source.state, designId);
  const nodeId = preview?.nodeId ?? null;
  const version = preview?.version ?? null;
  const sources = useMemo<BlobSource[]>(() => (nodeId ? [{ key: PREVIEW_FILE, nodeId, version }] : []), [nodeId, version]);
  const urls = useBlobUrls(source.storage, source.workspaceId, sources);
  const url = nodeId ? (urls.get(PREVIEW_FILE) ?? null) : null;
  const [failed, setFailed] = useState<string | null>(null);
  return <PreviewPicture url={coverOf(url, failed) === "picture" ? url : null} fallback={fallback} onError={() => setFailed(url)} />;
}
