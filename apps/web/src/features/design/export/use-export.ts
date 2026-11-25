import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { findChild, nodeAtPath } from "@/lib/tree/tree-state";
import { filesStore } from "@/features/files/files-store";
import { nodeDelta } from "@/features/files/tree-ops";
import { errorMessage } from "@/features/tasks/api";
import { parentPath } from "../new-design/request";
import type { LoadedDesign } from "../extensions";
import { exportDesign, saveBlob } from "./api";
import { downloadName, folderLabel, type ExportFormat, type ExportScale } from "./files";
import type { SaveFolder } from "./folders";

/*
 * Download and Save for the Export popover and the inspector's Export section. Save makes the
 * `exports` folder on its first use. Both say what happened in a toast.
 */

export interface ExportChoice {
  artboards: readonly string[];
  format: ExportFormat;
  scale: ExportScale;
}

export function useExporter(design: LoadedDesign) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const [pending, setPending] = useState<"download" | "save" | null>(null);

  const names = (ids: readonly string[]) =>
    ids.map((id, index) => design.artboards.find((artboard) => artboard.id === id)?.tree.name ?? `Artboard ${index + 1}`);

  async function download(choice: ExportChoice): Promise<boolean> {
    if (pending) return false;
    setPending("download");
    try {
      const result = await exportDesign(workspace.id, design.nodeId, { artboards: [...choice.artboards], format: choice.format, scale: choice.scale });
      if (result.kind === "file") {
        saveBlob(result.blob, result.name ?? downloadName({ designName: design.name, artboardNames: names(choice.artboards), format: choice.format, scale: choice.scale }));
      }
      return true;
    } catch (error) {
      toast.error("Couldn't export the design", { description: exportError(error) });
      return false;
    } finally {
      setPending(null);
    }
  }

  /** The folder, made when it isn't there yet (`exports` beside the design). */
  async function ensureFolder(folder: SaveFolder): Promise<boolean> {
    if (folder.node || !session) return Boolean(folder.node);
    const state = session.tree.getState();
    const parent = nodeAtPath(state, parentPath(folder.path));
    const name = folder.path.split("/").filter(Boolean).pop();
    if (!parent || parent.kind !== "folder" || !name) return false;
    if (findChild(state, parent.id, name)) return true;
    try {
      const made = await session.storage.createNode({ parentId: parent.id, name, kind: "folder" });
      const delta = nodeDelta(session.tree.getState(), made);
      if (delta) session.tree.load(delta);
      return true;
    } catch (error) {
      // Someone made it a moment ago.
      return isApiError(error, "name_taken");
    }
  }

  async function save(choice: ExportChoice, folder: SaveFolder): Promise<boolean> {
    if (pending) return false;
    setPending("save");
    try {
      if (!(await ensureFolder(folder))) {
        toast.error(`Couldn't make the folder ${folderLabel(folder.path)}`);
        return false;
      }
      const result = await exportDesign(workspace.id, design.nodeId, { artboards: [...choice.artboards], format: choice.format, scale: choice.scale, saveTo: folder.path });
      const files = result.kind === "saved" ? result.files : [];
      toast.success(files.length === 1 ? `Saved ${files[0]!.path.split("/").pop()}` : `Saved ${files.length} files`, {
        description: `In ${folderLabel(folder.path)}`,
        action: {
          label: "Show",
          onClick: () => {
            const target = session ? nodeAtPath(session.tree.getState(), folder.path) : undefined;
            if (!target) return;
            const store = filesStore(workspace.id);
            store.setExpanded(target.id, true);
            store.select(target.id);
          },
        },
      });
      return true;
    } catch (error) {
      toast.error("Couldn't save the export", { description: exportError(error) });
      return false;
    } finally {
      setPending(null);
    }
  }

  return { download, save, pending };
}

function exportError(error: unknown): string {
  if (isApiError(error) && error.status === 503) return "The renderer is busy. Try again in a moment.";
  if (isApiError(error) && error.status === 413) return "That's more than an export can hold: at most 50 artboards and 100 MB.";
  if (isApiError(error, "forbidden")) return "You can read this folder, not change it.";
  return errorMessage(error, "Try again.");
}
