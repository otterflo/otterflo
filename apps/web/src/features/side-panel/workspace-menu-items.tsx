import { DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { LayoutSubmenu } from "@/shell/layout-controls";
import { useLayoutState } from "@/shell/layout-store";

/**
 * The workspace's own items in the workspace menu (`slots.workspaceMenuItems`): Layout, while a
 * file is open beside the chat. The side panel's view actions (Refresh files, Collapse all folders
 * and the rest) are its header's ··· (./home-view-menu.tsx).
 */
export function WorkspaceMenuItems() {
  const { presets } = useLayoutState();
  if (presets.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <LayoutSubmenu />
    </>
  );
}
