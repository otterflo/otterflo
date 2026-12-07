import { Link, useSearch } from "@tanstack/react-router";
import { TreeRow } from "@otterflo/ui/components/tree";
import { Home01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { filesStore, useFilesState } from "../files-store";
import { isHome, workbenchView } from "./home-tab";

/**
 * Home, the first row of the Files tree (W139): goes to Files Home, and is selected while it shows,
 * until another row is. It is no file, so it never takes part in moves, renames or drops. Tab
 * reaches it; ↓ goes on to the tree's rows.
 */
export function HomeTreeRow() {
  const { workspace } = useActiveWorkspace();
  const files = useFilesState(workspace.id);
  const search = useSearch({ strict: false }) as { chat?: string };
  // Selected while Home shows, unless another row was chosen since (a folder, to look inside).
  const showing = workbenchView({ activeTab: files.tabs.active, chatId: search.chat }) === "home";
  return (
    <TreeRow
      depth={0}
      selected={showing && (isHome(files.selectedId) || files.selectedId === null)}
      icon={<HugeiconsIcon icon={Home01Icon} strokeWidth={1.5} aria-hidden />}
      render={<Link {...at.home()} />}
      onClick={() => filesStore(workspace.id).goHome()}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          const tree = event.currentTarget.closest('[role="tree"]');
          (tree?.querySelector<HTMLElement>('[data-node-id][tabindex="0"]') ?? tree?.querySelector<HTMLElement>("[data-node-id]"))?.focus();
        } else if (event.key === " ") {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
    >
      Home
    </TreeRow>
  );
}
