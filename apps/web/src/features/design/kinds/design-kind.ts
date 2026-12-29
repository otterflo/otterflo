import { useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { manifestKind, parseManifest } from "@otterflo/design";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { findChild, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { artboardNodes } from "../model/design-files";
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
 * What design.json said last, while its newest version is read. An agent saves the file with every
 * artboard it makes: the design somebody has open stays open then, and a list doesn't lose it for a moment.
 */
export function kindBefore(client: QueryClient, workspaceId: string, manifest: TreeNode): DesignKindRef | null {
  const { queryKey } = fileTextQuery({} as StorageClient, workspaceId, manifest.id, null);
  const read = client.getQueriesData<{ text: string; version: number }>({ queryKey: queryKey.slice(0, -1) }).flatMap(([, data]) => data ?? []);
  const last = read.reduce<(typeof read)[number] | null>((newest, each) => (newest && newest.version >= each.version ? newest : each), null);
  return last && kindRefOf(last.text);
}

/**
 * The kind of the design `designId`, or null while design.json is read for the first time. A design without
 * design.json (a legacy `.design` folder), or one whose design.json can't be read, is HTML.
 */
export function useDesignKind(designId: string | null | undefined): DesignKindRef | null {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const client = useQueryClient();
  const manifest = manifestNodeOf(state, designId);
  const query = useQuery(manifestQuery(session?.storage ?? null, workspace.id, manifest));
  return useMemo(() => {
    if (!designId) return null;
    if (!manifest) return state.loaded ? UI : null;
    if (query.data) return kindRefOf(query.data.text);
    return kindBefore(client, workspace.id, manifest) ?? (query.isError ? UI : null);
  }, [designId, manifest, state.loaded, query.isError, query.data, client, workspace.id]);
}

/** The designs of `designIds` only their design.json tells the kind of. One with artboards is HTML, and so is one without that file. */
export function unknownKinds(state: TreeState, designIds: readonly string[]): [designId: string, manifest: TreeNode][] {
  return designIds.flatMap((id): [string, TreeNode][] => {
    const manifest = artboardNodes(state, id).length > 0 ? null : manifestNodeOf(state, id);
    return manifest ? [[id, manifest]] : [];
  });
}

/**
 * The kinds of many designs at once (the Designs page), by node id; a design read for the first time is absent.
 * It reads design.json only where the tree doesn't say it already, so a hundred designs aren't a hundred reads.
 */
export function useDesignKinds(designIds: readonly string[]): ReadonlyMap<string, DesignKindRef> {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const client = useQueryClient();
  const unknown = useMemo(() => unknownKinds(state, designIds), [state, designIds]);
  const results = useQueries({ queries: unknown.map(([, manifest]) => manifestQuery(session?.storage ?? null, workspace.id, manifest)) });
  const key = results.map((result) => (result.data ? `${result.data.version}` : result.isError ? "e" : "-")).join(",");
  return useMemo(() => {
    const kinds = new Map<string, DesignKindRef>(designIds.map((id) => [id, UI]));
    unknown.forEach(([id, manifest], index) => {
      const result = results[index]!;
      const kind = result.data ? kindRefOf(result.data.text) : kindBefore(client, workspace.id, manifest);
      if (kind) kinds.set(id, kind);
      else if (!result.isError) kinds.delete(id);
    });
    return kinds;
    // `key` says when an answer changed.
  }, [designIds, unknown, key, client, workspace.id]);
}
