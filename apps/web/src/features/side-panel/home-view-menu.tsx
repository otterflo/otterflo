import type { ReactNode } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { ArrowReloadHorizontalIcon, HugeiconsIcon, Location01Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode } from "@/lib/tree/tree-state";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { sectionOf } from "./collapse-folders";
import { useOpenSection } from "./ui-settings";

/**
 * Home's side panel ··· (its view actions; the workspace's own items are in the menu at the bottom left):
 * show the open file, expand or collapse every section, and refresh. Folder actions (new file,
 * new folder, collapse, new team folder, show hidden files) are on Team Folders' and Private's own
 * headers and ··· menus (the founder, 2026-12-13).
 */
export function HomeViewMenuItems({ sectionItems }: { sectionItems: ReactNode }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const session = useWorkspaceStorage();
  const store = filesStore(workspace.id);
  const openSection = useOpenSection(workspace.id);
  const open = files.tabs.active ? getNode(state, files.tabs.active) : undefined;

  const showOpenFile = () => {
    if (!open) return;
    openSection(sectionOf(state, open.id));
    store.expand(ancestorsOf(state, open.id).map((ancestor) => ancestor.id));
    store.select(open.id);
    requestAnimationFrame(() =>
      document.querySelector(`[role=treeitem][data-node-id="${CSS.escape(open.id)}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  };

  return (
    <>
      <DropdownMenuItem disabled={!open} onClick={showOpenFile}>
        <HugeiconsIcon icon={Location01Icon} strokeWidth={1.5} />
        Show the open file
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {sectionItems}
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => void session?.sync.refresh().catch(() => {})}>
        <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
        Refresh files
      </DropdownMenuItem>
    </>
  );
}
