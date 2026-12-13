import { FileAddIcon, FoldVerticalIcon, FolderAddIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { setShowHiddenFiles, useShowHiddenFiles } from "@/features/files/hidden-files";
import { useCanWrite } from "@/features/files/use-teams";
import { newItemFolder, openFoldersIn, type FolderScope } from "./collapse-folders";
import type { SectionMenuItem } from "./registry";

/**
 * Team Folders' and Private's header buttons, as a code editor's explorer has them: New file, New
 * folder, Collapse all folders (the founder, 2026-12-13). New items go in the selected folder,
 * beside the selected file, or in `fallbackId`, and are named in the tree; Collapse closes this
 * tree's open folders only.
 */
export function useFolderHeaderActions(scope: FolderScope, fallbackId: string | null): readonly SectionMenuItem[] {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const canWrite = useCanWrite();
  const target = newItemFolder(state, files.selectedId, fallbackId, scope);
  const canCreate = Boolean(target && canWrite(target.rootId, target.folderId));
  const create = (kind: "file" | "folder") => {
    if (target) filesStore(workspace.id).startEdit({ mode: "create", parentId: target.folderId, kind });
  };
  const open = openFoldersIn(state, files.expanded, scope);
  return [
    { label: "New file", group: "new", icon: <HugeiconsIcon icon={FileAddIcon} strokeWidth={1.5} />, disabled: !canCreate, onSelect: () => create("file") },
    { label: "New folder", group: "new", icon: <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />, disabled: !canCreate, onSelect: () => create("folder") },
    {
      label: "Collapse all folders",
      group: "view",
      icon: <HugeiconsIcon icon={FoldVerticalIcon} strokeWidth={1.5} />,
      disabled: open.length === 0,
      onSelect: () => {
        const store = filesStore(workspace.id);
        for (const id of open) store.setExpanded(id, false);
      },
    },
  ];
}

/**
 * Show hidden files (names starting with a dot: repos' `.gitignore`, agents' `.claude`), in Team
 * Folders' and Private's ··· menus (the founder, 2026-12-13). One setting for both, kept on this device.
 */
export function useHiddenFilesMenuItem(): SectionMenuItem {
  const showHidden = useShowHiddenFiles();
  return { label: "Show hidden files", checked: showHidden, onSelect: () => setShowHiddenFiles(!showHidden) };
}
