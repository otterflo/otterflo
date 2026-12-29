import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { parseArtboard, parseManifest, type ParsedArtboard } from "@otterflo/design";
import type { Pictured } from "@/features/changes/picture-of";
import { fileTextQuery } from "@/features/files/content";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { diffArtboards, layersTitle, manifestWords, onlyChangedArtboard, type ArtboardDiff } from "./design-changes";
import type { DesignChange } from "./use-design-history";

/** One version of a file's text. A version never changes, so it is read once. */
function useTextAt(nodeId: string | null, version: number | null, enabled = true) {
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage()?.storage as StorageClient;
  return useQuery({ ...fileTextQuery(storage, workspace.id, nodeId ?? "", version), enabled: enabled && Boolean(storage && nodeId) && version !== null, retry: 1 });
}

export interface ArtboardVersion {
  /** Null while it is read, and when it can't be. */
  tree: ParsedArtboard | null;
  isLoading: boolean;
}

/** An artboard as it was at `version`. */
export function useArtboardAt(nodeId: string | null, version: number | null, enabled = true): ArtboardVersion {
  const { data, isLoading } = useTextAt(nodeId, version, enabled);
  const tree = useMemo(() => {
    if (!data?.text.includes("data-artboard")) return null;
    try {
      return parseArtboard(data.text);
    } catch {
      return null;
    }
  }, [data]);
  return { tree, isLoading };
}

/** What changed in an artboard. Null until both versions are read. */
export const useArtboardDiff = (before: ParsedArtboard | null, after: ParsedArtboard | null): ArtboardDiff | null =>
  useMemo(() => (before && after ? diffArtboards(before, after) : null), [before, after]);

const saveOf = (changes: readonly Pictured[] | undefined) => changes?.find(({ kind, from, to }) => kind === "changed" && from !== null && to !== null) ?? null;

/** What a change is called, more exactly once its files are read: "Updated the headline in “Fix it”". They are read once it was `seen`. */
export function useChangeTitle({ title, files }: Pick<DesignChange, "title" | "files">, seen: boolean): string {
  const artboard = useMemo(() => onlyChangedArtboard(files), [files]);
  const before = useArtboardAt(artboard?.nodeId ?? null, artboard?.from ?? null, seen);
  const after = useArtboardAt(artboard?.nodeId ?? null, artboard?.to ?? null, seen);
  const diff = useArtboardDiff(before.tree, after.tree);

  const [only] = files;
  const manifest = files.length === 1 && only?.kind === "manifest" ? saveOf(only.changes) : null;
  const was = useTextAt(manifest?.nodeId ?? null, manifest?.from ?? null, seen).data;
  const is = useTextAt(manifest?.nodeId ?? null, manifest?.to ?? null, seen).data;

  if (artboard && diff) return layersTitle(after.tree!.name ?? files[0]!.name, diff, after.tree!.root.oid) ?? title;
  return (was && is && manifestWords(parseManifest(was.text), parseManifest(is.text))) || title;
}
