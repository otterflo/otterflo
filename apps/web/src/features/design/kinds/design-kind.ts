import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { manifestKind, parseManifest } from "@otterflo/design";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { findChild, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { isKindId, type DesignKindId } from "./registry";

/*
 * What a design is (contracts/design.md, "Kinds"), read from its design.json: the tree knows the
 * file, not what it says. The read is the same query the canvas and the covers use (by the file's
 * version), so it is made once and shared.
 */

/** A design's kind: today's HTML artboards, a CAD model or a circuit board, or one this build doesn't know. */
export type DesignKindRef = { id: "ui" } | { id: DesignKindId } | { id: "unknown"; name: string };

const UI: DesignKindRef = { id: "ui" };

/** The kind design.json's text says (no text: no design.json, a legacy design, which is HTML). */
export function kindRefOf(text: string | null | undefined): DesignKindRef {
  if (text === null || text === undefined) return UI;
  const manifest = parseManifest(text);
  const kind = manifestKind(manifest);
  if (kind === "ui") return UI;
  if (kind === "unknown") return { id: "unknown", name: String(manifest.kind) };
  return isKindId(kind) ? { id: kind } : UI;
}

/** design.json in a design folder, as the tree has it. */
export function manifestNodeOf(state: TreeState, designId: string | null | undefined): TreeNode | null {
  if (!designId) return null;
  const node = findChild(state, designId, "design.json");
  return node?.kind === "file" ? node : null;
}

function manifestQuery(storage: StorageClient | null, workspaceId: string, manifest: TreeNode | null) {
  return {
    ...fileTextQuery(storage as StorageClient, workspaceId, manifest?.id ?? "", manifest?.version ?? null),
    enabled: Boolean(storage && manifest),
    retry: 1,
  };
}

/**
 * The kind of the design `designId`, or null while design.json is read. A design without
 * design.json (a legacy `.design` folder), or one whose design.json can't be read, is HTML.
 */
export function useDesignKind(designId: string | null | undefined): DesignKindRef | null {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const manifest = manifestNodeOf(state, designId);
  const query = useQuery(manifestQuery(session?.storage ?? null, workspace.id, manifest));
  return useMemo(() => {
    if (!designId) return null;
    if (!manifest) return state.loaded ? UI : null;
    if (query.isError) return UI;
    return query.data ? kindRefOf(query.data.text) : null;
  }, [designId, manifest, state.loaded, query.isError, query.data]);
}

/** The kinds of many designs at once (the Designs list), by node id; a design still being read is absent. */
export function useDesignKinds(designIds: readonly string[]): ReadonlyMap<string, DesignKindRef> {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const manifests = designIds.map((id) => [id, manifestNodeOf(state, id)] as const);
  const results = useQueries({ queries: manifests.map(([, manifest]) => manifestQuery(session?.storage ?? null, workspace.id, manifest)) });
  const key = results.map((result) => (result.data ? `${result.data.version}` : result.isError ? "e" : "-")).join(",");
  return useMemo(() => {
    const kinds = new Map<string, DesignKindRef>();
    manifests.forEach(([id, manifest], index) => {
      const result = results[index]!;
      if (!manifest) kinds.set(id, UI);
      else if (result.isError) kinds.set(id, UI);
      else if (result.data) kinds.set(id, kindRefOf(result.data.text));
    });
    return kinds;
    // `key` says when an answer changed.
  }, [designIds.join(","), key, state]);
}
