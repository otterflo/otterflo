import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Add01Icon,
  ArrowReloadHorizontalIcon,
  Folder01Icon,
  FolderOpenIcon,
  HugeiconsIcon,
  Location01Icon,
  UnfoldLessIcon,
  UnfoldMoreIcon,
  ViewIcon,
  ViewOffIcon,
} from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, childrenOf, getNode } from "@/lib/tree/tree-state";
import { EXPAND_ALL_LIMITS, foldersToExpand } from "@/features/files/explorer-rows";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { setShowHiddenFiles, useShowHiddenFiles } from "@/features/files/hidden-files";
import { openNewTeamspace } from "./new-teamspace-dialog";

/**
 * Home's side panel ··· (its view actions; the workspace's own items are the footer's menu):
 * show the open file, expand or collapse every folder or every section, show hidden files,
 * refresh, and a new teamspace.
 */
export function HomeViewMenuItems({ onSections }: { onSections: (open: boolean) => void }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const files = useFilesState(workspace.id);
  const session = useWorkspaceStorage();
  const showHidden = useShowHiddenFiles();
  const store = filesStore(workspace.id);
  const open = files.tabs.active ? getNode(state, files.tabs.active) : undefined;

  const showOpenFile = () => {
    if (!open) return;
    store.expand(ancestorsOf(state, open.id).map((ancestor) => ancestor.id));
    store.select(open.id);
    requestAnimationFrame(() =>
      document.querySelector(`[role=treeitem][data-node-id="${CSS.escape(open.id)}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  };

  const expandAll = () => {
    const { ids, capped } = foldersToExpand(state, childrenOf(state, null), { showHidden });
    store.expand(ids);
    if (capped) {
      toast(`Opened ${ids.length} folders`, {
        description: `It stops at ${EXPAND_ALL_LIMITS.folders} folders or ${EXPAND_ALL_LIMITS.depth} levels, so the side panel stays quick.`,
      });
    }
  };

  const collapseAll = () => {
    for (const id of files.expanded) store.setExpanded(id, false);
  };

  return (
    <>
      <DropdownMenuItem disabled={!open} onClick={showOpenFile}>
        <HugeiconsIcon icon={Location01Icon} strokeWidth={1.5} />
        Show the open file
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={expandAll}>
        <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.5} />
        Expand all folders
      </DropdownMenuItem>
      <DropdownMenuItem disabled={files.expanded.size === 0} onClick={collapseAll}>
        <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />
        Collapse all folders
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onSections(true)}>
        <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={1.5} />
        Expand all sections
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onSections(false)}>
        <HugeiconsIcon icon={UnfoldLessIcon} strokeWidth={1.5} />
        Collapse all sections
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {/* The eye in the leading slot like the other icons; on, its ✓ at the trailing edge. */}
      <DropdownMenuCheckboxItem checked={showHidden} onCheckedChange={(checked) => setShowHiddenFiles(Boolean(checked))}>
        <HugeiconsIcon icon={showHidden ? ViewIcon : ViewOffIcon} strokeWidth={1.5} />
        Show hidden files
      </DropdownMenuCheckboxItem>
      <DropdownMenuItem onClick={() => void session?.sync.refresh().catch(() => {})}>
        <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
        Refresh files
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={openNewTeamspace}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
        New teamspace…
      </DropdownMenuItem>
    </>
  );
}
