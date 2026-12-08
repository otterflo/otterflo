import { DropdownMenuItem } from "@otterflo/ui/components/dropdown-menu";
import { ArrowReloadHorizontalIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { LayoutSubmenu } from "@/shell/layout-controls";
import { useCurrentActivity } from "@/shell/open-item";

/**
 * The workspace's own items in the workspace menu (`slots.workspaceMenuItems`), which were the
 * ··· menu beside the workspace's name in Home's side panel: Refresh files, Close all folders (on
 * Home, while some are open) and Layout (while a file is open beside the chat).
 */
export function WorkspaceMenuItems() {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const files = useFilesState(workspace.id);
  const onHome = useCurrentActivity() === "files";
  return (
    <>
      <DropdownMenuItem onClick={() => void session?.sync.refresh().catch(() => {})}>
        <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
        Refresh files
      </DropdownMenuItem>
      {onHome && files.expanded.size > 0 ? (
        <DropdownMenuItem
          onClick={() => {
            const store = filesStore(workspace.id);
            for (const id of files.expanded) store.setExpanded(id, false);
          }}
        >
          <span className="size-4 shrink-0" />
          Close all folders
        </DropdownMenuItem>
      ) : null}
      <LayoutSubmenu />
    </>
  );
}
