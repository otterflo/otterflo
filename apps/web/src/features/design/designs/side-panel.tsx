import { Link, useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { DropdownMenuItem } from "@otterflo/ui/components/dropdown-menu";
import { PanelRow, RowButton } from "@otterflo/ui/components/panel-row";
import { Tag } from "@otterflo/ui/components/tag";
import { TeamBoxRow } from "@otterflo/ui/components/team-box";
import { ColorsIcon, GridViewIcon, HugeiconsIcon, PaintBoardIcon, SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { bringChat } from "@/features/chats/beside/moves";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { isDesignNode } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { useHasSharedItems } from "@/features/files/shared-with-you";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { ItemIcon } from "@/features/icons";
import { ActivitySidePanel, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { useFavorites } from "@/features/side-panel/favorites";
import { FavoritesRows, type FavoritesFilter } from "@/features/side-panel/favorites-section";
import { PanelNote } from "@/features/side-panel/panel-state";
import { usePanelOpen } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { openRowMenu } from "@/features/side-panel/row-menu";
import { useTeamFilter, type TeamFilter } from "@/features/side-panel/team-filter";
import { TeamFolders, useHasTeamFolders } from "@/features/side-panel/team-folders";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, workspaceRelativePath } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode } from "@/lib/tree/tree-state";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { useDesignKinds } from "../kinds/design-kind";
import { KIND_IDS, kindBasics } from "../kinds/registry";
import { NewDesignHost } from "../new-design/new-design-dialog";
import { useNewDesignStart } from "../new-design/places";
import { openNewDesign } from "../new-design/store";
import { listEverything } from "./brand-kits";
import { DesignsMenu, useDesignDialogs } from "./design-menu";
import { newestChange, type DesignEntry } from "./list";
import { designPanelGroups } from "./panel-groups";
import { countDesigns, DESIGNS_SHOWN, type DesignsSearch, type DesignsShown } from "./search";
import { useNewDesigns } from "./seen";
import { filesOfDesigns } from "./writing";

/**
 * Designs' side panel: + New design, what the wall can show (all of them, brand kits, and circuit boards
 * and CAD models when there are some), then the designs by where they are. Each team folder is a box: a
 * click on it shows that team's designs on the wall, its chevron lists them. Favorites, Shared with you
 * and Private are there when they hold a design.
 */
export function DesignSidePanel() {
  const state = useTreeState();
  const { workspace } = useActiveWorkspace();
  const onWall = useRouterState({ select: (router) => workspaceRelativePath(router.location.pathname) }) === "/design";
  const search = useSearch({ strict: false }) as DesignsSearch;
  const start = useNewDesignStart();
  const everything = useEverything();
  const kinds = useDesignKinds(useMemo(() => everything.flatMap(({ node, isKit }) => (isKit ? [] : [node.id])), [everything]));
  const counts = useMemo(() => countDesigns(everything, kinds), [everything, kinds]);
  const row = (shown: DesignsShown, icon: typeof GridViewIcon) => (
    <PinnedRow
      label={DESIGNS_SHOWN.find(({ id }) => id === shown)!.title}
      icon={icon}
      trailing={counts[shown]}
      selected={onWall && !search.team && (search.show ?? "all") === shown}
      render={
        <Link
          {...at.designs()}
          search={(previous: Record<string, unknown>) => ({ ...(onWall ? previous : {}), team: undefined, show: shown === "all" ? undefined : shown })}
          activeOptions={{ exact: true, includeSearch: true }}
        />
      }
    />
  );
  return (
    <ActivitySidePanel
      key={workspace.id}
      activity="design"
      title={<span className="truncate">Designs</span>}
      menu={(sectionItems) => (
        <>
          {sectionItems}
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          <NewRow label="New design" onOpen={() => openNewDesignIn(start ? { id: start } : null)} className="mb-3.5" />
          {row("all", GridViewIcon)}
          {row("kits", ColorsIcon)}
          {KIND_IDS.map((id) => (counts[id] > 0 || (onWall && search.show === id) ? <Fragment key={id}>{row(id, kindBasics(id).icon)}</Fragment> : null))}
        </PinnedRows>
      }
      sections={DESIGN_SECTIONS}
    >
      <NewDesignHost />
    </ActivitySidePanel>
  );
}

/** + New design: the window for one in this folder. False without a folder. */
export function openNewDesignIn(folder: Pick<TreeNode, "id"> | null): boolean {
  if (!folder) return false;
  openNewDesign(folder.id);
  return true;
}

function useEverything(): DesignEntry[] {
  const state = useTreeState();
  const { workspace } = useActiveWorkspace();
  return useMemo(() => listEverything(state, workspace.name), [state, workspace.name]);
}

function useGroups() {
  const state = useTreeState();
  const { byRoot } = useTeamsByRoot();
  const everything = useEverything();
  return useMemo(() => designPanelGroups(state, [...byRoot.values()], everything), [state, byRoot, everything]);
}

/** The design that is open now, by its address. */
function useOpenDesignId(): string | null {
  const params = useParams({ strict: false }) as { design?: string };
  return idFromSlug(params.design);
}

/** What every row says about its design besides its name. */
interface RowFacts {
  selectedId: string | null;
  fresh: ReadonlySet<string>;
  writing: ReadonlyMap<string, unknown>;
  /** The design whose menu is open. */
  openId: string | null;
}

/** The designs of a section, with one menu for all of them. */
function DesignRows({ designs, children }: { designs: readonly DesignEntry[]; children: (facts: RowFacts) => ReactNode }) {
  const navigate = useNavigate();
  const state = useTreeState();
  const { nodes } = useAgentActivity();
  const { openDialog, dialogs } = useDesignDialogs();
  const selectedId = useOpenDesignId();
  const fresh = useNewDesigns();
  const writing = useMemo(() => filesOfDesigns(state, nodes), [state, nodes]);
  return (
    <>
      <DesignsMenu
        find={(id) => designs.find(({ node }) => node.id === id)}
        // From here the question needs the design on screen: what it is about has to be seen.
        onAsk={({ node }) => {
          void navigate(at.design(node));
          bringChat();
        }}
        openDialog={openDialog}
        render={<div />}
      >
        {(openId) => children({ selectedId, fresh, writing, openId })}
      </DesignsMenu>
      {dialogs}
    </>
  );
}

function rowOf(design: DesignEntry, { selectedId, fresh, writing, openId }: RowFacts) {
  const { node, stem } = design;
  return {
    "data-design": node.id,
    label: stem,
    icon: design.isKit ? <HugeiconsIcon icon={ColorsIcon} strokeWidth={1.5} className="size-4" /> : <ItemIcon nodeId={node.id} fallback={<NodeIcon nodeId={node.id} name={node.name} role="design" />} />,
    selected: node.id === selectedId,
    render: <Link {...at.design(node)} />,
    tag: fresh.has(node.id) ? (
      <Tag tone="blue" size="row">
        New
      </Tag>
    ) : null,
    working: writing.has(node.id),
    menu: <RowButton label={`More for ${stem}`} aria-haspopup="menu" aria-expanded={openId === node.id} onClick={(event) => openRowMenu(event.currentTarget)} />,
  };
}

const NONE: readonly string[] = [];

/** Which boxes and projects are open: those the person opened, and the ones around the design that is open, until they close them. */
function useOpenBoxes(around: readonly string[]): [ReadonlySet<string>, (key: string, open: boolean) => void] {
  const { workspace } = useActiveWorkspace();
  const [opened, set] = usePanelOpen("design-teams", workspace.id, NONE);
  const here = around.join();
  const [closed, setClosed] = useState<{ here: string; keys: readonly string[] }>({ here, keys: NONE });
  const closedHere = closed.here === here ? closed.keys : NONE;
  const open = useMemo(() => new Set([...opened, ...around].filter((key) => !closedHere.includes(key))), [opened, here, closedHere]);
  return [
    open,
    (key, value) => {
      set(key, value);
      setClosed({ here, keys: value ? closedHere.filter((each) => each !== key) : [...closedHere, key] });
    },
  ];
}

function TeamFoldersRows() {
  const groups = useGroups();
  const canWrite = useCanWrite();
  const filter = useDesignTeams();
  const selectedId = useOpenDesignId();
  const byTeam = useMemo(() => new Map(groups.teams.map((group) => [group.team.id, group])), [groups]);
  const inTeams = useMemo(() => groups.teams.flatMap((group) => [...group.projects.flatMap(({ items }) => items), ...group.items]), [groups]);
  const around = useMemo(() => {
    for (const { team, projects, items } of groups.teams) {
      if (items.some(({ node }) => node.id === selectedId)) return [team.id];
      const project = projects.find((each) => each.items.some(({ node }) => node.id === selectedId));
      if (project) return [team.id, project.project.id];
    }
    return NONE;
  }, [groups, selectedId]);
  const [open, toggle] = useOpenBoxes(around);
  return (
    <DesignRows designs={inTeams}>
      {(facts) => (
        <TeamFolders
          filter={filter}
          count={(team) => byTeam.get(team.id)?.count}
          open={open}
          onToggle={toggle}
          menuItems={(team) =>
            canWrite(team.rootId) ? (
              <DropdownMenuItem onClick={() => openNewDesign(team.rootId)}>
                <HugeiconsIcon icon={PaintBoardIcon} strokeWidth={1.5} />
                New design here
              </DropdownMenuItem>
            ) : null
          }
          rows={(team: Team) => {
            const group = byTeam.get(team.id);
            if (!group?.count) return <PanelNote boxed>No designs yet</PanelNote>;
            return (
              <>
                {group.projects.map(({ project, items }) => (
                  <div key={project.id} className="contents">
                    <TeamBoxRow
                      label={project.name}
                      icon={<ItemIcon nodeId={project.id} fallback={<ProjectIcon />} />}
                      count={items.length}
                      open={open.has(project.id)}
                      onToggle={() => toggle(project.id, !open.has(project.id))}
                    />
                    {open.has(project.id) ? items.map((design) => <TeamBoxRow key={design.node.id} level={2} {...rowOf(design, facts)} />) : null}
                  </div>
                ))}
                {group.items.map((design) => (
                  <TeamBoxRow key={design.node.id} {...rowOf(design, facts)} />
                ))}
              </>
            );
          }}
        />
      )}
    </DesignRows>
  );
}

/** A click on a team shows all of its designs: a kind picked before would hide some of them. */
function useDesignTeams(): Pick<TeamFilter, "chosen" | "link"> {
  const { chosen, link } = useTeamFilter({ page: at.designs() });
  return {
    chosen,
    link: (value) => {
      const to = link(value);
      const search = to.search as (previous: Record<string, unknown>) => Record<string, unknown>;
      return { ...to, search: ((previous: Record<string, unknown>) => ({ ...search(previous), show: undefined })) as typeof to.search };
    },
  };
}

function FlatRows({ which }: { which: "private" | "shared" }) {
  const designs = useGroups()[which];
  return (
    <DesignRows designs={designs}>
      {(facts) => (
        <div className="flex flex-col px-2">
          {designs.map((design) => {
            const { tag, working: _working, ...row } = rowOf(design, facts);
            // Its icon stands under those in the boxes.
            return <PanelRow key={design.node.id} {...row} count={tag} className="pl-7 [--row-gap:7px]" />;
          })}
        </div>
      )}
    </DesignRows>
  );
}

/** Favorites: starred designs only, opened in Designs. */
function useDesignFavorites(): FavoritesFilter {
  const selectedId = useOpenDesignId();
  const navigate = useNavigate();
  return {
    only: (item, node, state) => item.kind === "node" && isDesignNode(node, state),
    openItem: (_item, node) => {
      if (!node) return false;
      void navigate(at.design(node));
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
    Body: TeamFoldersRows,
    useVisible: useHasTeamFolders,
    useLatest: () => newestChange(useGroups().teams.flatMap((group) => [...group.items, ...group.projects.flatMap((project) => project.items)])),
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
    useLatest: () => newestChange(useGroups().shared),
  },
  {
    id: "private",
    label: "Private",
    labelIcon: <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-label="Only you" className="size-3 shrink-0" />,
    Body: () => <FlatRows which="private" />,
    useVisible: () => useGroups().private.length > 0,
    useLatest: () => newestChange(useGroups().private),
  },
];
