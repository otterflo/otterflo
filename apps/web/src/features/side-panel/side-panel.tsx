import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { Add01Icon, BookOpen01Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn, workspaceRelativePath } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { isCodeTab } from "@/features/github/format";
import { isTableTab } from "@/features/sources/table-tab";
import { NewDesignHost } from "@/features/design/new-design/new-design-dialog";
import { RepoDropHost } from "@/features/github/repo-drop-dialog";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { isHome, workbenchView } from "@/features/files/home/home-tab";
import "./builtin-sections";
import { ActivitySidePanel, PinnedRow, PinnedRows } from "./activity-side-panel";
import { HomeViewMenuItems } from "./home-view-menu";
import { NewTeamspaceHost } from "./new-teamspace-dialog";
import { useSidePanelSections } from "./registry";
import { HOME_PANEL } from "./sections";

/**
 * The Home side panel (Paper "Home · For everyone", "Side panel · section states";
 * contracts/side-panel.md): its name, the pinned + New and Guide, then the sections in
 * the person's order (Favorites, Teamspaces, Shared with you, Private, Chats), each collapsible
 * and movable from its ··· menu or by dragging its name. The frame is every activity's
 * (./activity-side-panel.tsx); order and collapsed sections are the person's UI settings, so they
 * follow them to every device.
 */
export function HomeSidePanel() {
  const { workspace } = useActiveWorkspace();
  const store = filesStore(workspace.id);
  const sections = useSidePanelSections();

  // Files that were deleted or moved out of reach leave their tabs and selection, whichever
  // sections are open. A database table's tab (W39) and Home (W139) aren't nodes: they stay. The
  // map's old tab (W116) goes: the Guide replaced it.
  const tree = useTreeState();
  useEffect(() => {
    if (tree.loaded) store.prune((id) => tree.nodes.has(id) || isTableTab(id) || isCodeTab(id) || isHome(id));
  }, [tree, store]);

  return (
    <ActivitySidePanel
      activity={HOME_PANEL}
      title={<span className="truncate">Home</span>}
      menu={(sectionItems) => <HomeViewMenuItems sectionItems={sectionItems} />}
      pinned={<HomePinnedRows />}
      sections={sections}
    >
      <NewTeamspaceHost />
      {/* New › Design (W111, ⌥⌘D) and a drop on a repo folder (W114c): one host for every tree. */}
      <NewDesignHost />
      <RepoDropHost />
    </ActivitySidePanel>
  );
}

/**
 * + New and Guide, pinned above the sections. + New opens Home with its ask box focused
 * (`?ask=1`, read by Home); Guide opens the Guide page (`/guide`, 3R5Y-0).
 */
function HomePinnedRows() {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const files = useFilesState(workspace.id);
  const path = useRouterState({ select: (router) => workspaceRelativePath(router.location.pathname) });
  const search = useSearch({ strict: false }) as { chat?: string };
  // Selected while Home shows, unless a row was chosen since (a folder, to look inside).
  const onHome =
    path === "/" && workbenchView({ activeTab: files.tabs.active, chatId: search.chat }) === "home" && (files.selectedId === null || isHome(files.selectedId));
  const onGuide = path === "/guide" || path === "/map";
  const goHome = () => {
    filesStore(workspace.id).goHome();
    void navigate({ href: `${pathIn(workspace.slug, at.home())}?ask=1` });
  };
  const goGuide = () => void navigate(at.guide());
  return (
    <PinnedRows>
      <PinnedRow label="New" icon={Add01Icon} selected={onHome} onOpen={goHome} strong />
      <PinnedRow label="Guide" icon={BookOpen01Icon} selected={onGuide} onOpen={goGuide} />
    </PinnedRows>
  );
}

