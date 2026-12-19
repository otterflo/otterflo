import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { SidebarMenuSkeleton } from "@otterflo/ui/components/sidebar";
import { Tree, TreeAgentWorking, TreeRow } from "@otterflo/ui/components/tree";
import {
  Alert02Icon,
  ArrowReloadHorizontalIcon,
  Compass01Icon,
  Home01Icon,
  HugeiconsIcon,
  Settings02Icon,
  SquareLock02Icon,
  UserIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { pendingApprovalsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, workspaceRelativePath } from "@/lib/links";
import { isStringArray, useStoredState } from "@/lib/local-storage";
import { sourcesQuery } from "@/features/sources/api";
import { onTreeKeys, SourceRows } from "@/features/sources/side-panel";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { ActivitySidePanel, MetaCount, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { PanelTree, usePanelOpen } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { groupByTeamspace } from "@/features/side-panel/teamspace-groups";
import { defaultOpenKeys, NOTHING_YET, teamspaceNodes } from "@/features/side-panel/teamspace-tree";
import { activityQuery, catalogQuery, pluginsQuery, teamPluginsQuery } from "./api";
import { AddPluginMenu, useConnecting } from "./connecting";
import { canOpen, rowTitle, statusNote } from "./format";
import { pluginTarget } from "./home";
import { CategoryIcon } from "./discover/category-icon";
import { lookupsOnCount, lookupsSummaryQuery } from "./discover/lookups-stub";
import { LOOKUP_COUNT } from "./discover/marketplace";
import { discoverAt } from "./discover/routes";
import { pluginOwners, teamPluginRows } from "./panel-groups";
import { ProviderTile } from "./provider-tile";
import type { Plugin } from "./types";

/** How many changes through each account wait for the person: their pending write cards. */
function useWaitingByAccount(workspaceId: string): ReadonlyMap<string, number> {
  const approvals = useQuery(pendingApprovalsQuery(workspaceId));
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const approval of approvals.data ?? []) {
      const accountId = (approval as { plugin?: { account?: { id?: string } } | null }).plugin?.account?.id;
      if (accountId) counts.set(accountId, (counts.get(accountId) ?? 0) + 1);
    }
    return counts;
  }, [approvals.data]);
}

/**
 * The Plugins side panel (W142; 2026-12-08 the frame every activity has): + Add a plugin (the + menu
 * of what the person may connect) and Home pinned, then
 * Teamspaces (each teamspace's plugins, Shared or Each person, as its page shows them), Workspace
 * (the workspace's own accounts, GitHub and databases, a database opening to its tables), Yours (the
 * person's own accounts). Discover and Lookups sit under Home (contracts/lookups.md, "Side panel"): Discover's
 * categories replace Browse, and `?category=` keeps working on the home. A connected plugin
 * shows the halftone sea while a run uses it, how many changes wait for the person, or a warning.
 */
export function PluginsSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const manage = workspace.role !== "member";
  const queryClient = useQueryClient();
  const { start, dialogs } = useConnecting();
  const rest = useRouterState({ select: (state) => workspaceRelativePath(state.location.pathname) });
  const search = useSearch({ strict: false }) as { category?: string };
  const catalog = useQuery(catalogQuery(workspace.id));
  const lookups = useQuery(lookupsSummaryQuery(workspace.id));
  const lookupsOn = lookups.data ? lookupsOnCount(lookups.data, LOOKUP_COUNT) : (catalog.data?.categories?.find((row) => row.id === "lookups")?.count ?? null);

  return (
    <ActivitySidePanel
      activity="plugins"
      title={<span className="truncate">Plugins</span>}
      menu={(sectionItems) => (
        <>
          {sectionItems}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void queryClient.invalidateQueries({ queryKey: ["workspaces", workspace.id, "plugins"] })}>
            <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
            Refresh
          </DropdownMenuItem>
          {manage ? (
            <DropdownMenuItem onClick={() => void navigate(at.settings("plugins"))}>
              <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.5} />
              Plugin settings
            </DropdownMenuItem>
          ) : null}
        </>
      )}
      pinned={
        <PinnedRows>
          {/* + Add a plugin: what the person may connect, by group; with nothing to add, the catalog. */}
          <AddPluginMenu onConnect={start} trigger={<NewRow label="Add a plugin" />} onNothingToAdd={() => void navigate(BROWSE_ALL)} />
          <PinnedRow label="Home" icon={Home01Icon} selected={rest === "/plugins" && !search.category} onOpen={() => void navigate({ ...at.plugins(), search: {} })} />
          <PinnedRow label="Discover" icon={Compass01Icon} selected={rest.startsWith("/plugins/discover")} onOpen={() => void navigate({ ...discoverAt.discover(), search: {} })} />
          <PinnedRow
            label="Lookups"
            icon={<CategoryIcon category="lookups" className="size-4" />}
            selected={rest.startsWith("/plugins/lookups")}
            trailing={<MetaCount value={lookupsOn} />}
            onOpen={() => void navigate(discoverAt.lookups())}
          />
        </PinnedRows>
      }
      sections={PLUGINS_SECTIONS}
    >
      {dialogs}
    </ActivitySidePanel>
  );
}

/** The whole catalog: where + Add a plugin goes when there's nothing the person may add from its menu. */
export const BROWSE_ALL = { ...discoverAt.discover(), search: {} };

/** What the Plugins activity shows now: a plugin's page (by id), GitHub's, or the home with a group. */
function usePluginsHere() {
  const rest = useRouterState({ select: (state) => workspaceRelativePath(state.location.pathname) });
  const search = useSearch({ strict: false }) as { category?: string; table?: string };
  const params = useParams({ strict: false }) as { source?: string; account?: string };
  return { rest, search, params, openId: idFromSlug(params.account) ?? idFromSlug(params.source), onGithub: rest === "/plugins/github" };
}

/** Each teamspace's plugins (Shared, Each person), as the teamspace's page reads them. */
function TeamspacesRows() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const { teams, loading } = useTaskTeams();
  const plugins = useQuery(pluginsQuery(workspace.id));
  const here = usePluginsHere();
  const perTeam = useQueries({ queries: teams.map((team) => ({ ...teamPluginsQuery(workspace.id, team.id), retry: false, staleTime: 30_000 })) });
  const groups = useMemo(() => {
    const items = teams.flatMap((team, index) => teamPluginRows(team.id, perTeam[index]?.data, plugins.data ?? []).map((row) => ({ team: team.id, row })));
    return groupByTeamspace(teams, [], items, (item) => ({ teamId: item.team, projectId: null })).teams;
  }, [teams, perTeam.map((query) => query.dataUpdatedAt).join(","), plugins.data]);
  const nodes = teamspaceNodes(groups, {
    project: () => ({ key: "", label: "", icon: null }),
    item: ({ row }) => ({
      key: `plugin:${row.key}`,
      label: row.providerName,
      title: row.handle ? `${row.providerName} · ${row.handle}` : row.providerName,
      icon: <ProviderTile provider={row.provider} name={row.providerName} group={row.group} size={16} />,
      muted: !row.available,
      meta: <span className="shrink-0 pl-2 text-xs text-muted-foreground group-aria-selected/tree-row:text-selected-foreground">{row.mode === "shared" ? "Shared" : "Each person"}</span>,
      selected: Boolean(row.accountId && here.openId === row.accountId),
      onOpen: () => {
        if (row.accountId) void navigate(at.pluginAccount({ id: row.accountId, handle: row.handle }));
        else if (row.needsYours) void navigate({ ...at.plugins(), search: { connect: row.provider, owner: "me" } });
        else {
          const team = groups.find((group) => group.items.some((item) => item.row.key === row.key))?.team;
          if (team) void navigate({ ...at.teamspace(team), hash: "plugins" });
        }
      },
    }),
  });
  const defaults = useMemo(() => defaultOpenKeys(nodes), [nodes.map((node) => `${node.key}${node.muted ? "-" : "+"}`).join(",")]);
  const [open, toggle] = usePanelOpen("plugins", workspace.id, defaults);
  return <PanelTree label="Team Folders" nodes={nodes} open={open} onToggle={toggle} loading={loading} />;
}

/**
 * Connected plugins of one owner (the workspace's, or the person's own): the halftone sea while a
 * run uses one, how many changes wait for the person, a warning; a database opens to its tables.
 */
function ConnectedRows({ owner }: { owner: "workspace" | "yours" }) {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const manage = workspace.role !== "member";
  const plugins = useQuery(pluginsQuery(workspace.id));
  const activity = useQuery(activityQuery(workspace.id));
  const sources = useQuery(sourcesQuery(workspace.id));
  const waiting = useWaitingByAccount(workspace.id);
  const here = usePluginsHere();
  const live = useMemo(() => new Set((activity.data?.plugins ?? []).filter((plugin) => plugin.live).map((plugin) => plugin.id)), [activity.data]);
  const [expanded, setExpanded] = useStoredState<string[]>(`otterflo.${workspace.id}.sources.expanded`, [], isStringArray);
  const open = new Set(expanded);
  const list = pluginOwners(plugins.data ?? [], me.user.id)[owner];

  // The database open on the right opens in the tree, once, as it is opened.
  useEffect(() => {
    const id = idFromSlug(here.params.source);
    if (id) setExpanded((previous) => (previous.includes(id) ? previous : [...previous, id]));
  }, [here.params.source, setExpanded]);

  if (plugins.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading plugins" className="px-2">
        {Array.from({ length: 3 }, (_, index) => (
          <SidebarMenuSkeleton key={index} showIcon />
        ))}
      </div>
    );
  }
  if (plugins.isError) {
    return (
      <div className="flex flex-col items-start gap-2 px-3.5 pt-1 text-xs text-muted-foreground">
        Can't load the plugins.
        <Button size="sm" variant="outline" onClick={() => void plugins.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (list.length === 0) {
    return <p className="px-3.5 py-1 text-sm text-muted-foreground/60">{NOTHING_YET}</p>;
  }
  return (
    <Tree aria-label={owner === "workspace" ? "Workspace plugins" : "Your plugins"} className="px-2" onKeyDown={onTreeKeys}>
      {list.map((plugin, index) => {
        const source = plugin.kind === "database" ? sources.data?.find((candidate) => candidate.id === plugin.id) : undefined;
        if (source) {
          return (
            <SourceRows
              key={plugin.id}
              source={source}
              depth={0}
              manage={manage}
              expanded={open.has(source.id)}
              selected={here.openId === source.id && !here.search.table}
              selectedTable={here.openId === source.id ? (here.search.table ?? null) : null}
              focusable={here.openId ? here.openId === source.id : index === 0}
              onToggle={() => setExpanded((previous) => (previous.includes(source.id) ? previous.filter((item) => item !== source.id) : [...previous, source.id]))}
              onOpen={() => void navigate({ ...at.database(source), search: {} })}
              onOpenTable={(table) => void navigate({ ...at.database(source), search: (previous: { tab?: string }) => ({ tab: previous.tab === "overview" ? undefined : previous.tab, table }) })}
            />
          );
        }
        return (
          <PluginRow
            key={plugin.id}
            plugin={plugin}
            viewerId={me.user.id}
            selected={plugin.kind === "github" ? here.onGithub : here.openId === plugin.id}
            focusable={here.openId ? here.openId === plugin.id : index === 0}
            live={live.has(plugin.id)}
            waiting={waiting.get(plugin.id) ?? 0}
          />
        );
      })}
    </Tree>
  );
}


const PLUGINS_SECTIONS: readonly SidePanelSection[] = [
  { id: "teamspaces", label: "Team Folders", Body: TeamspacesRows },
  { id: "workspace", label: "Workspace", Body: () => <ConnectedRows owner="workspace" /> },
  {
    id: "yours",
    label: "Yours",
    labelIcon: <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-label="Only you" className="size-3 shrink-0" />,
    Body: () => <ConnectedRows owner="yours" />,
    useVisible: () => {
      const { workspace, me } = useActiveWorkspace();
      const plugins = useQuery(pluginsQuery(workspace.id));
      return pluginOwners(plugins.data ?? [], me.user.id).yours.length > 0;
    },
    useNewItem: () => {
      const navigate = useNavigate();
      return { label: "Connect your own", onSelect: () => void navigate({ ...at.plugins(), search: { category: "all" } }) };
    },
  },
];

/** One plugin in Connected: its page, and one signal at the right. Someone else's own account is its row only. */
function PluginRow({ plugin, viewerId, selected, focusable, live, waiting }: { plugin: Plugin; viewerId: string; selected: boolean; focusable: boolean; live: boolean; waiting: number }) {
  const note = statusNote(plugin);
  const own = plugin.owner.kind === "person";
  const trailing = live ? (
    <TreeAgentWorking />
  ) : waiting > 0 ? (
    <span title={`${waiting} waiting for you`} className="flex h-4 min-w-4 items-center justify-center rounded-[5px] bg-warning/15 px-1 text-2xs font-semibold text-warning tabular-nums">
      {waiting}
    </span>
  ) : note?.tone === "warning" ? (
    <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} role="img" aria-label={note.text} className="size-3.5 text-warning" />
  ) : own ? (
    <HugeiconsIcon icon={UserIcon} strokeWidth={2} role="img" aria-label={plugin.owner.kind === "person" && plugin.owner.userId === viewerId ? "Yours" : "Someone's own"} className="size-3 text-muted-foreground" />
  ) : null;
  const openable = canOpen(plugin, viewerId);
  return (
    <TreeRow
      data-tree-row=""
      depth={0}
      selected={selected}
      tabIndex={focusable ? 0 : -1}
      icon={<ProviderTile provider={plugin.provider} name={plugin.providerName} group={plugin.group} connectedDatabase={plugin.kind === "database"} size={16} />}
      trailing={trailing}
      title={note ? `${rowTitle(plugin)} · ${note.text}` : rowTitle(plugin)}
      className={cn(!openable && "text-muted-foreground")}
      render={openable ? <Link {...pluginTarget(plugin)} search={{}} /> : undefined}
    >
      {rowTitle(plugin)}
    </TreeRow>
  );
}
