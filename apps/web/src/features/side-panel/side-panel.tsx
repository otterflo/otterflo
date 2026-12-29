import { useEffect } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { NewDesignHost } from "@/features/design/new-design/new-design-dialog";
import { RepoDropHost } from "@/features/github/repo-drop-dialog";
import { filesStore } from "@/features/files/files-store";
import { tabStays } from "@/features/files/page-tabs";
import "./builtin-sections";
import { ActivitySidePanel, PinnedRows } from "./activity-side-panel";
import { HomeViewMenuItems } from "./home-view-menu";
import { HomeNewMenu } from "./new-menu";
import { NewTeamspaceHost } from "./new-teamspace-dialog";
import { useSidePanelSections } from "./registry";
import { HOME_PANEL } from "./sections";

/**
 * The Home side panel (contracts/side-panel.md): its name, + New, then the sections in the person's
 * order (by default Chats, Favorites, Team Folders, Shared with you, Private), each collapsible and
 * movable from its ··· menu or by dragging its name. The frame is every activity's
 * (./activity-side-panel.tsx); order and collapsed sections are the person's UI settings, so they
 * follow them to every device.
 */
export function HomeSidePanel() {
  const { workspace } = useActiveWorkspace();
  const store = filesStore(workspace.id);
  const sections = useSidePanelSections();

  // Files that were deleted or moved out of reach leave their tabs and selection, whichever
  // sections are open. A database table's tab (W39), Home (W139), the Guide's and a teamspace's
  // aren't nodes: they stay. The map's old tab (W116) goes: the Guide replaced it.
  const tree = useTreeState();
  useEffect(() => {
    if (tree.loaded) store.prune((id) => tabStays(id, (each) => tree.nodes.has(each)));
  }, [tree, store]);

  return (
    <ActivitySidePanel
      activity={HOME_PANEL}
      title={<span className="truncate">Home</span>}
      menu={(sectionItems) => <HomeViewMenuItems sectionItems={sectionItems} />}
      pinned={
        <PinnedRows>
          <HomeNewMenu />
        </PinnedRows>
      }
      sections={sections}
    >
      <NewTeamspaceHost />
      {/* New › Design (W111, ⌥⌘D) and a drop on a repo folder (W114c): one host for every tree. */}
      <NewDesignHost />
      <RepoDropHost />
    </ActivitySidePanel>
  );
}
