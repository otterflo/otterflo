import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { parseManifest } from "@otterflo/design";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage, type WorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, findChild, pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { nodeDelta } from "@/features/files/tree-ops";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite } from "@/features/files/use-teams";
import { isKindTextName, KindFilesSession, type KindFilesDeps, type KindFilesState, type TreeFile } from "./kind-files";
import { PREVIEW_FILE, PREVIEW_MEDIA_TYPE } from "./preview-refresh";
import type { KindDesign } from "./registry";

/*
 * A CAD model or circuit board open in KindView: its text files from the tree and storage
 * (./kind-files.ts), design.json as read, who may change it, and where Export and the picture
 * write. Saves go through useFileActions().save, as every text file's do.
 */

export interface UseKindDesign {
  session: KindFilesSession;
  state: KindFilesState;
  design: KindDesign;
  canEdit: boolean;
  /** Writes a file into the design folder (`exports/bracket.stl`), making its folders; a new version when it is there. A failure says so in a toast. */
  writeFile(path: string, data: Uint8Array | string, mediaType?: string): Promise<void>;
  /** Saves preview.png at the design's top, quietly; resolves to the version written, rejects on any failure (a conflict included). */
  savePreview(png: Uint8Array): Promise<number>;
}

/** The text files at the design's top, as the tree has them. */
export function topTextFiles(children: readonly TreeNode[]): TreeFile[] {
  return children.filter((child) => child.kind === "file" && isKindTextName(child.name)).map((child) => ({ name: child.name, nodeId: child.id, version: child.version ?? null }));
}

export function useKindDesign(node: TreeNode, sourceFiles: readonly string[]): UseKindDesign {
  const { workspace } = useActiveWorkspace();
  const storageSession = useWorkspaceStorage();
  const tree = useTreeState();
  const queryClient = useQueryClient();
  const actions = useFileActions();
  const canWrite = useCanWrite();

  const deps = useMemo<KindFilesDeps | null>(() => {
    if (!storageSession) return null;
    const { storage } = storageSession;
    return {
      read: async (nodeId, version) => (await queryClient.fetchQuery(fileTextQuery(storage, workspace.id, nodeId, version))).text,
      save: (nodeId, text, baseVersion, mediaType, options) => actions.save(nodeId, text, baseVersion, mediaType, options),
      create: async (name, text, mediaType) => {
        const made = await storage.createFile({ parentId: node.id, name, body: text, mediaType });
        const delta = nodeDelta(storageSession.tree.getState(), made.node);
        if (delta) storageSession.tree.load(delta);
        return { nodeId: made.node.id, version: made.version.version };
      },
    };
  }, [storageSession, queryClient, workspace.id, actions, node.id]);

  const [session] = useState(() => {
    if (!deps) throw new Error("The design opened before the workspace's storage.");
    return new KindFilesSession(deps);
  });
  useEffect(() => {
    if (deps) session.setDeps(deps);
  }, [session, deps]);
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);

  const files = useMemo(() => topTextFiles(childrenOf(tree, node.id)), [tree, node.id]);
  const wanted = sourceFiles.join("\n");
  useEffect(() => session.sync(files, wanted ? wanted.split("\n") : []), [session, files, wanted]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);

  // Warn before leaving with text that hasn't saved.
  const dirty = state.saveState !== "saved";
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      session.flush();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, session]);

  const path = pathOf(tree, node.id) ?? node.path;
  const manifestText = state.files["design.json"]?.text ?? null;
  const design = useMemo<KindDesign>(
    () => ({ nodeId: node.id, path, name: node.name, manifest: parseManifest(manifestText), files: state.files }),
    [node.id, path, node.name, manifestText, state.files],
  );

  async function writeFile(relative: string, data: Uint8Array | string, mediaType = "application/octet-stream") {
    if (!storageSession) return;
    try {
      await writeDesignFile(storageSession, node.id, relative, data, mediaType);
    } catch (error) {
      toast.error(`Couldn't save “${relative}”`, { description: error instanceof Error ? error.message : "Try again." });
      throw error;
    }
  }

  // The same write as Export's, without a word to the person: a refresh that fails changes nothing they see.
  async function savePreview(png: Uint8Array) {
    if (!storageSession) throw new Error("The workspace's storage isn't open.");
    return writeDesignFile(storageSession, node.id, PREVIEW_FILE, png, PREVIEW_MEDIA_TYPE);
  }

  return { session, state, design, canEdit: canWrite(node.rootId, node.id), writeFile, savePreview };
}

/**
 * Writes a file into a design folder (`exports/bracket.stl`, `preview.png`), making its folders:
 * a new version over the one the tree has when it is there already (someone's newer one is a
 * conflict), else a new file. The tree takes the result at once. Throws and says nothing itself;
 * resolves to the version written.
 */
export async function writeDesignFile(
  storageSession: Pick<WorkspaceStorage, "storage" | "tree">,
  designId: string,
  relative: string,
  data: Uint8Array | string,
  mediaType: string,
): Promise<number> {
  const { storage } = storageSession;
  const parts = relative.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((part) => part === "." || part === "..")) throw new Error(`Not a path in the design: ${relative}`);
  const name = parts.pop()!;
  const apply = (made: Parameters<typeof nodeDelta>[1]) => {
    const delta = nodeDelta(storageSession.tree.getState(), made);
    if (delta) storageSession.tree.load(delta);
  };
  let parentId = designId;
  for (const folder of parts) {
    const found = findChild(storageSession.tree.getState(), parentId, folder);
    if (found?.kind === "folder") parentId = found.id;
    else {
      const made = await storage.createNode({ parentId, name: folder, kind: "folder" });
      apply(made);
      parentId = made.id;
    }
  }
  const body = typeof data === "string" ? data : new Blob([data as BlobPart], { type: mediaType });
  const existing = findChild(storageSession.tree.getState(), parentId, name);
  const result =
    existing?.kind === "file" && existing.version
      ? await storage.saveContent(existing.id, body, { baseVersion: existing.version, mediaType })
      : await storage.createFile({ parentId, name, body, mediaType });
  apply(result.node);
  return result.version.version;
}

/** Hands the person a file to save, as Download does. */
export function downloadBytes(name: string, data: Uint8Array | string, mediaType = "application/octet-stream"): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mediaType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
