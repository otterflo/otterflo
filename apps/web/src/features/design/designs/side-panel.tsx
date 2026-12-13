import { useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import { SquareLock02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, workspaceRelativePath } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, type TreeNode } from "@/lib/tree/tree-state";
import { isDesignNode } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { isMyFilesRoot } from "@/features/files/my-files";
import { useHasSharedItems } from "@/features/files/shared-with-you";
import { ItemIcon } from "@/features/icons";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { ActivitySidePanel, MetaCount, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { FavoritesRows, type FavoritesFilter } from "@/features/side-panel/favorites-section";
import { useFavorites } from "@/features/side-panel/favorites";
import { PanelTree, usePanelOpen, type PanelNode } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { defaultOpenKeys, projectKey, teamspaceNodes } from "@/features/side-panel/teamspace-tree";
import { NewDesignHost } from "../new-design/new-design-dialog";
import { openNewDesign } from "../new-design/store";
import { kindBasics } from "../kinds/registry";
import { setDesignsFilter, useDesignsFilter, type DesignsFilter } from "./kind-filter";
import { listDesigns, type DesignEntry } from "./list";
import { designPanelGroups } from "./panel-groups";

/**
 * Design's side panel (2026-12-08; the frame is every activity's): + New design pinned, then
 * Favorites (starred designs), Teamspaces (each teamspace, its projects holding designs, then its
 * other designs), Shared with you and Private, each shown when it holds a design. A design opens in
 * Design, here.
 */
export function DesignSidePanel() {
  const state = useTreeState();
  const rest = useRouterState({ select: (router) => workspaceRelativePath(router.location.pathname) });
  const privateRoot = useMemo(() => childrenOf(state, null).find(isMyFilesRoot) ?? null, [state]);
  const navigate = useNavigate();
  const filter = useDesignsFilter();
  const showDesigns = (next: DesignsFilter) => {
    setDesignsFilter(next);
    void navigate(at.designs());
  };
  return (
    <ActivitySidePanel
      activity="design"
      title={<span className="truncate">Design</span>}
      menu={(sectionItems) => (
        <>
          {sectionItems}
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          <NewRow label="New design" onOpen={() => openNewDesignIn(privateRoot)} />
          <PinnedRow label="All designs" icon={<NodeIcon name="" role="design" />} selected={rest === "/design" && filter === "all"} onOpen={() => showDesigns("all")} />
          {/* The Designs list's kind tabs, from here too (the founder's mock, 2026-12-13). */}
          <PinnedRow label="PCB designs" icon={<HugeiconsIcon icon={kindBasics("pcb").icon} strokeWidth={1.5} aria-hidden />} selected={rest === "/design" && filter === "pcb"} onOpen={() => showDesigns("pcb")} />
          <PinnedRow label="CAD models" icon={<HugeiconsIcon icon={kindBasics("cad").icon} strokeWidth={1.5} aria-hidden />} selected={rest === "/design" && filter === "cad"} onOpen={() => showDesigns("cad")} />
        </PinnedRows>
      }
      sections={DESIGN_SECTIONS}
    >
      <NewDesignHost />
    </ActivitySidePanel>
  );
}

/** + New design: the New design dialog, for a design in the person's Private. False without one. */
export function openNewDesignIn(privateRoot: Pick<TreeNode, "id"> | null): boolean {
  if (!privateRoot) return false;
  openNewDesign(privateRoot.id);
  return true;
}

/** The design open in Design now, by its address. */
function useOpenDesignId(): string | null {
  const params = useParams({ strict: false }) as { design?: string };
  return idFromSlug(params.design);
}

/** Opens a design in Design. */
function useOpenDesign() {
  const navigate = useNavigate();
  return (node: TreeNode) => void navigate(at.design(node));
}

function useGroups() {
  const state = useTreeState();
  const { teams } = useTaskTeams();
  return useMemo(() => designPanelGroups(state, teams, listDesigns(state)), [state, teams]);
}

function designRow(design: DesignEntry, selectedId: string | null, open: (node: TreeNode) => void): PanelNode {
  return {
    key: `design:${design.node.id}`,
    label: design.stem,
    icon: <ItemIcon nodeId={design.node.id} fallback={<NodeIcon nodeId={design.node.id} name={design.node.name} role="design" />} />,
    selected: design.node.id === selectedId,
    title: `${design.stem} · ${design.folderPath}`,
    onOpen: () => open(design.node),
  };
}

function TeamspacesRows() {
  const { workspace } = useActiveWorkspace();
  const { loading } = useTaskTeams();
  const groups = useGroups();
  const selectedId = useOpenDesignId();
  const open = useOpenDesign();
  const nodes = useMemo(
    () =>
      teamspaceNodes(groups.teams, {
        item: (design) => designRow(design, selectedId, open),
        project: ({ project, items }) => ({
          key: projectKey(project.id),
          label: project.name,
          icon: <ItemIcon nodeId={project.id} fallback={<ProjectIcon />} />,
          meta: <MetaCount value={items.length} />,
          children: items.map((design) => designRow(design, selectedId, open)),
        }),
      }),
    [groups, selectedId],
  );
  const defaults = useMemo(() => defaultOpenKeys(nodes), [nodes]);
  const [openKeys, toggle] = usePanelOpen("design", workspace.id, defaults);
  return <PanelTree label="Team Folders" nodes={nodes} open={openKeys} onToggle={toggle} loading={loading} />;
}

function FlatRows({ which }: { which: "private" | "shared" }) {
  const { workspace } = useActiveWorkspace();
  const groups = useGroups();
  const selectedId = useOpenDesignId();
  const open = useOpenDesign();
  const nodes = groups[which].map((design) => designRow(design, selectedId, open));
  const [openKeys, toggle] = usePanelOpen(`design-${which}`, workspace.id, NONE);
  return <PanelTree label={which === "private" ? "Private" : "Shared with you"} nodes={nodes} open={openKeys} onToggle={toggle} />;
}

const NONE: readonly string[] = [];

/** Favorites: starred designs only, opened in Design. */
function useDesignFavorites(): FavoritesFilter {
  const selectedId = useOpenDesignId();
  const open = useOpenDesign();
  return {
    only: (item, node, state) => item.kind === "node" && isDesignNode(node, state),
    openItem: (_item, node) => {
      if (!node) return false;
      open(node);
      return true;
    },
    isSelected: (item) => item.kind === "node" && item.id === selectedId,
  };
}

function DesignFavorites() {
  return <FavoritesRows {...useDesignFavorites()} />;
}

const DESIGN_SECTIONS: readonly SidePanelSection[] = [
  {
    id: "favorites",
    label: "Favorites",
    Body: DesignFavorites,
    useVisible: () => {
      const { workspace } = useActiveWorkspace();
      const state = useTreeState();
      return useFavorites(workspace.id).items.some((item) => item.kind === "node" && isDesignNode(getNode(state, item.id), state));
    },
  },
  {
    id: "teamspaces",
    label: "Team Folders",
    Body: TeamspacesRows,
    useLatest: () => newest(useGroups().teams.flatMap((group) => [...group.items, ...group.projects.flatMap((project) => project.items)])),
  },
  {
    id: "shared",
    label: "Shared with you",
    Body: () => <FlatRows which="shared" />,
    // The shared items' sync keeps the tree's shared designs in step, as on Home.
    useVisible: () => {
      useHasSharedItems();
      return useGroups().shared.length > 0;
    },
    useLatest: () => newest(useGroups().shared),
  },
  {
    id: "private",
    label: "Private",
    labelIcon: <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-label="Only you" className="size-3 shrink-0" />,
    Body: () => <FlatRows which="private" />,
    useVisible: () => useGroups().private.length > 0,
    useLatest: () => newest(useGroups().private),
  },
];

/** The newest change among designs, in milliseconds, for the new dot. */
function newest(designs: readonly DesignEntry[]): number | null {
  let latest: number | null = null;
  for (const design of designs) {
    const time = Date.parse(design.updatedAt);
    if (Number.isFinite(time) && (latest === null || time > latest)) latest = time;
  }
  return latest;
}
