import { useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { mediaTypeFromName } from "@/lib/files/media-types";
import { isApiError } from "@/lib/http/errors";
import { ConflictError } from "@/lib/storage/client";
import type { CommitResult, StorageNode } from "@/lib/storage/types";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode } from "@/lib/tree/tree-state";
import { useWorkspaceRuntime } from "@/shell/runtime/workspace-runtime";
import { useOpenItem } from "@/shell/use-open-item";
import { fileTextQuery } from "./content";
import { fileKind } from "./file-kinds";
import { filesStore } from "./files-store";
import { checkCreate, checkMove, checkRename, nodeDelta, removedDelta, uploadNames } from "./tree-ops";

/** Readable messages for the storage service's errors. */
function storageMessage(error: unknown): string {
  if (isApiError(error, "cross_root_move")) return "That can't move into another team folder.";
  if (isApiError(error, "name_taken")) return "Something with that name is already there.";
  if (isApiError(error, "forbidden")) return "You can read this folder, not change it.";
  if (isApiError(error, "too_large")) return "That file is too large.";
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

export interface SaveOutcome {
  result?: CommitResult;
  /** Someone saved first; the save didn't happen. */
  conflict?: ConflictError;
}

/**
 * Everything the files screen changes: create, rename, move, delete, upload and save.
 * Each write says that it is on its way, updates the tree as soon as the storage
 * service answers, and explains failures in a toast.
 */
export function useFileActions() {
  const session = useWorkspaceStorage();
  const { workspace } = useActiveWorkspace();
  const { syncActivity } = useWorkspaceRuntime();
  const queryClient = useQueryClient();
  const opener = useOpenItem();
  // Whether the workbench (the tabs and the editor) is on screen. Home's other pages (the Guide,
  // a teamspace's page) are in the same activity but show no tabs, so a file opened from them has
  // to go to its address rather than only become the active tab.
  const onWorkbench = useRouterState({ select: (router) => router.matches.some((match) => match.routeId.endsWith("/workbench")) });

  return useMemo(() => {
    const store = filesStore(workspace.id);
    const tree = () => session?.tree.getState();

    function applyNode(node: StorageNode) {
      const state = tree();
      if (!session || !state) return;
      const delta = nodeDelta(state, node);
      if (delta) session.tree.load(delta);
    }

    function reveal(nodeId: string): string[] {
      const state = tree();
      return state ? ancestorsOf(state, nodeId).map((ancestor) => ancestor.id) : [];
    }

    /** Shows a node in Files as itself: a tab in the editor (a design's editor, a task's page), and its row in the tree. */
    function show(nodeId: string, options: { background?: boolean; preview?: boolean } = {}) {
      store.openFile(nodeId, { ...options, reveal: reveal(nodeId) });
    }

    /**
     * Opens a node where it opens from the activity the person is in (shell/open-item.ts). In
     * Files: a tab here (a design's opens its editor, a file inside a design its design), a folder
     * in the tree. Elsewhere: its own activity (a design in Design, anything else in Files).
     */
    function open(nodeId: string, options: { background?: boolean; preview?: boolean } = {}) {
      const state = tree();
      const opening = opener.opening({ kind: "node", node: (state ? getNode(state, nodeId) : undefined) ?? { id: nodeId } });
      // A tab in Files, from Files' workbench: the address follows the tab. From the Guide or a
      // teamspace's page, the workbench isn't there to follow it, so go to the file's address too.
      if (opener.from === "files" && opening.how === "go" && opening.file) {
        show(opening.file, options);
        if (!onWorkbench && !options.background) opener.perform(opening);
      } else opener.perform(opening);
    }

    async function create(parentId: string, name: string, kind: "file" | "folder"): Promise<StorageNode | null> {
      const state = tree();
      if (!session || !state) return null;
      const problem = checkCreate(state, parentId, name);
      if (problem) {
        toast.error(problem);
        return null;
      }
      try {
        const node = await syncActivity.track({ kind: "create", label: name, parentId }, () =>
          session.storage.createNode({
            parentId,
            name,
            kind,
            mediaType: kind === "file" ? mediaTypeFromName(name) : undefined,
          }),
        );
        applyNode(node);
        if (kind === "file") {
          // Something new opens to be written in, with the cursor there: a page as a page, anything else as its text.
          if (fileKind(name, node.mediaType) !== "markdown") store.setMode(node.id, "edit");
          store.made(node.id);
          open(node.id);
        } else {
          store.expand([parentId, node.id]);
          store.select(node.id);
        }
        return node;
      } catch (error) {
        toast.error(`Couldn't create “${name}”`, { description: storageMessage(error) });
        return null;
      }
    }

    async function rename(nodeId: string, name: string): Promise<boolean> {
      const state = tree();
      if (!session || !state) return false;
      const problem = checkRename(state, nodeId, name);
      if (problem === "unchanged") return true;
      if (problem) {
        toast.error(problem);
        return false;
      }
      try {
        const node = await syncActivity.track({ kind: "rename", label: name, nodeId }, () =>
          session.storage.updateNode(nodeId, { name }),
        );
        applyNode(node);
        return true;
      } catch (error) {
        toast.error(`Couldn't rename to “${name}”`, { description: storageMessage(error) });
        return false;
      }
    }

    async function move(nodeId: string, targetId: string): Promise<boolean> {
      const state = tree();
      if (!session || !state) return false;
      const problem = checkMove(state, nodeId, targetId);
      if (problem === "unchanged") return true;
      if (problem) {
        toast.error(problem);
        return false;
      }
      const moving = getNode(state, nodeId);
      const name = moving?.name ?? "file";
      // Into another team folder (or between My files and a team's): the API checks the person can
      // change both, then storage takes the move with its ticket (contracts/access-token.md, "Move tickets").
      const across = moving !== undefined && getNode(state, targetId)?.rootId !== moving.rootId;
      try {
        const node = await syncActivity.track({ kind: "move", label: name, nodeId }, async () => {
          const moveTicket = across ? (await api.createMoveTicket(workspace.id, { nodeId, parentId: targetId })).ticket : undefined;
          return session.storage.updateNode(nodeId, { parentId: targetId, ...(moveTicket ? { moveTicket } : {}) });
        });
        applyNode(node);
        store.expand([targetId]);
        return true;
      } catch (error) {
        toast.error(`Couldn't move “${name}”`, { description: storageMessage(error) });
        return false;
      }
    }

    async function remove(nodeId: string): Promise<boolean> {
      const state = tree();
      if (!session || !state) return false;
      const name = getNode(state, nodeId)?.name ?? "file";
      try {
        await syncActivity.track({ kind: "delete", label: name, nodeId }, () => session.storage.deleteNode(nodeId));
        const latest = tree();
        const delta = latest ? removedDelta(latest, nodeId) : null;
        if (delta) session.tree.load(delta);
        return true;
      } catch (error) {
        toast.error(`Couldn't delete “${name}”`, { description: storageMessage(error) });
        return false;
      }
    }

    /** Uploads files into a folder. Names that are taken get " 2", " 3"… */
    async function upload(parentId: string, files: readonly File[]): Promise<StorageNode[]> {
      const state = tree();
      if (!session || !state || files.length === 0) return [];
      const names = uploadNames(
        state,
        parentId,
        files.map((file) => file.name),
      );
      store.expand([parentId]);
      const created: StorageNode[] = [];
      // A few at a time, so big batches don't flood the connection.
      const queue = files.map((file, index) => ({ file, name: names[index]! }));
      const worker = async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          const { file, name } = item;
          try {
            const result = await syncActivity.track({ kind: "upload", label: name, parentId }, () =>
              session.storage.createFile({
                parentId,
                name,
                body: file,
                mediaType: file.type || mediaTypeFromName(name),
              }),
            );
            applyNode(result.node);
            created.push(result.node);
          } catch (error) {
            toast.error(`Couldn't upload “${name}”`, { description: storageMessage(error) });
          }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (created.length === 1) store.select(created[0]!.id);
      return created;
    }

    /** Saves text. A save after someone else's comes back as a conflict, not an error. */
    /** Saves text. `quiet` leaves out the error toast, for autosave's retries after the first. */
    async function save(
      nodeId: string,
      text: string,
      baseVersion: number,
      mediaType?: string | null,
      options: { quiet?: boolean } = {},
    ): Promise<SaveOutcome> {
      const state = tree();
      if (!session || !state) return {};
      const node = getNode(state, nodeId);
      const name = node?.name ?? "file";
      try {
        const result = await syncActivity.track({ kind: "save", label: name, nodeId }, () =>
          session.storage.saveContent(nodeId, text, {
            baseVersion,
            mediaType: mediaType || node?.mediaType || mediaTypeFromName(name),
          }),
        );
        // The saved text is the new version's: seed it before the tree moves to that version,
        // so the open file never reloads (and a body never loses its selection or history).
        queryClient.setQueryData(fileTextQuery(session.storage, workspace.id, nodeId, result.version.version).queryKey, {
          text,
          version: result.version.version,
          mediaType: result.version.mediaType ?? null,
          contentHash: result.version.contentHash,
        });
        applyNode(result.node);
        syncActivity.dismissFailed();
        return { result };
      } catch (error) {
        if (error instanceof ConflictError) return { conflict: error };
        if (!options.quiet) toast.error(`Couldn't save “${name}”`, { description: storageMessage(error) });
        return {};
      }
    }

    /** An earlier version's content as the newest one, on top of the version that is known here. */
    async function restore(nodeId: string, version: number): Promise<boolean> {
      const state = tree();
      if (!session || !state) return false;
      const node = getNode(state, nodeId);
      const name = node?.name ?? "file";
      try {
        const result = await syncActivity.track({ kind: "rewind", label: name, nodeId }, () =>
          session.storage.restore(nodeId, version, { baseVersion: node?.version ?? undefined }),
        );
        applyNode(result.node);
        store.setDraft(nodeId, null);
        void queryClient.invalidateQueries({ queryKey: ["files", workspace.id, nodeId, "versions"] });
        return true;
      } catch (error) {
        const description = error instanceof ConflictError ? "Someone changed it just now. Look at it again." : storageMessage(error);
        toast.error(`Couldn't take “${name}” back`, { description });
        return false;
      }
    }

    /** Saves a copy to the computer. */
    async function download(nodeId: string, version?: number) {
      const state = tree();
      if (!session || !state) return;
      const node = getNode(state, nodeId);
      if (!node || node.kind !== "file") return;
      try {
        const { blob } = await session.storage.getContent(nodeId, { version });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = node.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (error) {
        toast.error(`Couldn't download “${node.name}”`, { description: storageMessage(error) });
      }
    }

    return { open, show, create, rename, move, remove, upload, save, restore, download };
  }, [session, workspace.id, syncActivity, queryClient, opener, onWorkbench]);
}

export type FileActions = ReturnType<typeof useFileActions>;
