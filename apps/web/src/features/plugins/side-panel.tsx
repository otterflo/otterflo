import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { SidebarMenuSkeleton } from "@otterflo/ui/components/sidebar";
import { ArrowReloadHorizontalIcon, HugeiconsIcon, MagicWand01Icon, Plug01Icon, ServerStack01Icon, Settings02Icon, UserGroupIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, type Target, workspaceRelativePath } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useLookupsNavCount } from "@/features/lookups/api";
import { lookupsAt } from "@/features/lookups/routes";
import { useRunners } from "@/features/runners/api";
import { runnersAt, runnersPlaceOf } from "@/features/runners/routes";
import { ActivitySidePanel, MetaCount, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { NOTHING_YET } from "@/features/side-panel/teamspace-tree";
import { skillCatalogQuery, skillPartsQuery } from "@/features/skills/api";
import { skillsCount } from "@/features/skills/catalog";
import { skillsAt } from "@/features/skills/routes";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { catalogQuery, connectedQuery, pluginsQuery, teamPluginsQuery } from "./api";
import { mcpServersQuery } from "./custom/api";
import { liveServers, sharedServers, teamServers } from "./custom/tools";
import { CategoryIcon } from "./discover/category-icon";
import { discoverAt } from "./discover/routes";
import { folderOrder, fraction, groupTitle, iconStrip, sharedWithEveryone, type StripPlugin, stripTitle, teamPluginRows } from "./panel-groups";
import { ProviderTile } from "./provider-tile";

/**
 * The Plugins side panel (P16, the founder, 2026-12-19; the frame every activity has): pinned,
 * + Add a custom plugin (the add flow: what the person may connect), Built-in Lookups (how many
 * are on), Plugins (the Plugins page, Discover renamed: connected / every app), Skills (added /
 * added and verified) and Runners (online / all; owners and admins). Then Team Folders, one row
 * per folder with its plugins as icons, and Workspace, one row for what is shared with everyone.
 * Home, Installed, Connections and the per-account rows left the panel; their pages keep their
 * addresses.
 */
export function PluginsSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const manage = workspace.role !== "member";
  const queryClient = useQueryClient();
  const rest = useRouterState({ select: (state) => workspaceRelativePath(state.location.pathname) });
  const counts = usePanelCounts();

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
          {/* + Add a custom plugin (P21): a server on the web, or one on this computer. Catalog apps connect from their own pages. */}
          <NewRow label="Add a custom plugin" selected={rest.startsWith("/plugins/custom/new")} onOpen={() => void navigate(at.newCustomPlugin())} />
          <PinnedRow
            label="Built-in Lookups"
            icon={<CategoryIcon category="lookups" className="size-4" />}
            selected={rest.startsWith("/plugins/lookups")}
            trailing={<MetaCount value={counts.lookups} />}
            onOpen={() => void navigate(lookupsAt.page())}
          />
          <PinnedRow label="Plugins" icon={Plug01Icon} selected={isPluginsPage(rest)} trailing={<MetaCount value={counts.plugins} />} onOpen={() => void navigate(BROWSE_ALL)} />
          <PinnedRow
            label="Skills"
            icon={MagicWand01Icon}
            selected={rest.startsWith("/plugins/skills")}
            trailing={<MetaCount value={counts.skills} />}
            onOpen={() => void navigate({ ...skillsAt.page(), search: {} })}
          />
          {counts.runners !== undefined ? (
            <PinnedRow
              label="Runners"
              icon={ServerStack01Icon}
              selected={runnersPlaceOf(rest) === "plugins"}
              trailing={<MetaCount value={counts.runners} />}
              onOpen={() => void navigate(runnersAt("plugins").list())}
            />
          ) : null}
        </PinnedRows>
      }
      sections={PLUGINS_SECTIONS}
    />
  );
}

/** The Plugins page, with nothing filtered. */
export const BROWSE_ALL = { ...discoverAt.discover(), search: {} };

/** The Plugins row is selected on the Plugins page, an app's page (its old Discover addresses) and a custom plugin's page. */
export function isPluginsPage(rest: string): boolean {
  return rest === "/plugins" || rest === "/plugins/" || rest.startsWith("/plugins/discover") || (rest.startsWith("/plugins/custom/") && !rest.startsWith("/plugins/custom/new"));
}

/**
 * The pinned rows' counts: lookups on; connected plugins of every app, the workspace's custom
 * plugins on both sides; skills added of added and
 * verified; runners online of all. Null while loading; `runners` undefined for members, who don't
 * see runners (W99).
 */
function usePanelCounts(): { lookups: number | null; plugins: string | null; skills: string | null; runners: string | null | undefined } {
  const { workspace } = useActiveWorkspace();
  const lookups = useLookupsNavCount(workspace.id);
  const catalog = useQuery(catalogQuery(workspace.id));
  const connected = useQuery({ ...connectedQuery(workspace.id), retry: false });
  // None until they load (an older server without custom plugins answers 404).
  const custom = useQuery({ ...mcpServersQuery(workspace.id), retry: false });
  const customs = liveServers(custom.data ?? []).length;
  const parts = useQuery({ ...skillPartsQuery(workspace.id), retry: false });
  const verified = useQuery(skillCatalogQuery(workspace.id));
  const runners = useRunners(workspace.id, workspace.role);
  const skills = useMemo(() => {
    if (!parts.data) return null;
    const list = parts.data.parts.flatMap((part) => part.skills);
    const count = skillsCount(list, verified.data?.skills ?? []);
    return fraction(count.added, count.total);
  }, [parts.data, verified.data]);
  return {
    lookups,
    plugins: fraction(connected.data === undefined ? undefined : connected.data.length + customs, catalog.data === undefined ? undefined : catalog.data.entries.length + customs),
    skills,
    runners: runners.allowed ? (runners.query.data ? fraction(runners.runners.filter((runner) => runner.status === "online").length, runners.runners.length) : null) : undefined,
  };
}

/** Each team folder: its icon, name and how many plugins it has, with their icons under the name. A click opens its page at its plugins. */
function TeamFolderRows() {
  const { workspace } = useActiveWorkspace();
  const { teams, loading } = useTaskTeams();
  const plugins = useQuery(pluginsQuery(workspace.id));
  const custom = useQuery({ ...mcpServersQuery(workspace.id), retry: false });
  const perTeam = useQueries({ queries: teams.map((team) => ({ ...teamPluginsQuery(workspace.id, team.id), retry: false, staleTime: 30_000 })) });
  const rows = useMemo(
    () =>
      folderOrder(teams).map((team) => {
        const index = teams.indexOf(team);
        return { team, plugins: [...teamPluginRows(team.id, perTeam[index]?.data, plugins.data ?? []), ...teamServers(team.id, custom.data ?? [])] };
      }),
    [teams, perTeam.map((query) => query.dataUpdatedAt).join(","), plugins.data, custom.data],
  );
  if (loading) return <RowsLoading label="Loading team folders" />;
  if (rows.length === 0) return <p className="px-3.5 py-1 text-sm text-muted-foreground/60">{NOTHING_YET}</p>;
  return (
    <ul aria-label="Team Folders" className="flex flex-col px-2">
      {rows.map(({ team, plugins: list }) => (
        <PanelGroupRow
          key={team.id}
          icon={<TeamFolderSquare team={team} size={16} />}
          name={team.name}
          plugins={list}
          target={{ ...at.teamspace(team), hash: "plugins" }}
          title={groupTitle(`${team.name}: its plugins`, list)}
        />
      ))}
    </ul>
  );
}

/** Workspace: one row, "Shared with everyone", the plugins connected for the whole workspace. Opens the Plugins page's Connected tab. */
function WorkspaceRow() {
  const { workspace } = useActiveWorkspace();
  const plugins = useQuery(pluginsQuery(workspace.id));
  const custom = useQuery({ ...mcpServersQuery(workspace.id), retry: false });
  const shared = useMemo(() => [...sharedWithEveryone(plugins.data ?? []), ...sharedServers(custom.data ?? [])], [plugins.data, custom.data]);
  if (plugins.isPending) return <RowsLoading label="Loading plugins" count={1} />;
  return (
    <ul aria-label="Workspace plugins" className="flex flex-col px-2">
      <PanelGroupRow
        icon={<HugeiconsIcon icon={UserGroupIcon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />}
        name="Shared with everyone"
        plugins={shared}
        target={{ ...discoverAt.discover(), search: { tab: "connected" } }}
        title={groupTitle("The plugins connected for the whole workspace", shared)}
      />
    </ul>
  );
}

/**
 * A row of the panel's groups (P16): its icon, its name (medium) and how many plugins at the right,
 * then their 16px icons under the name, six at most and "+N". The whole row is the link; its
 * tooltip and each icon's name the accounts by their own names, handles second.
 */
function PanelGroupRow({ icon, name, plugins, target, title }: { icon: ReactNode; name: string; plugins: readonly StripPlugin[]; target: Target & { hash?: string; search?: Record<string, unknown> }; title: string }) {
  const strip = iconStrip(plugins);
  const count = strip.shown.length + strip.more;
  return (
    <li data-panel-group={name}>
      <Link
        {...target}
        title={title}
        className="group/tree-row flex min-w-0 flex-col gap-1.5 rounded-sm py-1.5 pr-1.5 pl-1 text-sm text-sidebar-foreground outline-none select-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent"
      >
        <span className="flex h-5 min-w-0 items-center gap-1.5">
          <span aria-hidden className="w-4 shrink-0" />
          <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
          <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
          <MetaCount value={count} />
        </span>
        {count > 0 ? (
          <span data-strip="" className="flex min-w-0 items-center gap-1 pl-[44px]">
            {strip.shown.map((plugin) => (
              <span key={plugin.provider} title={stripTitle(plugin)} className="inline-flex">
                <ProviderTile provider={plugin.provider} name={plugin.providerName} group={plugin.group} size={16} />
              </span>
            ))}
            {strip.more > 0 ? <span className="pl-0.5 text-xs leading-4 text-muted-foreground tabular-nums">+{strip.more}</span> : null}
          </span>
        ) : (
          <span className="pl-[44px] text-xs leading-4 text-muted-foreground/70">No plugins yet</span>
        )}
      </Link>
    </li>
  );
}

function RowsLoading({ label, count = 3 }: { label: string; count?: number }) {
  return (
    <div aria-busy="true" aria-label={label} className="px-2">
      {Array.from({ length: count }, (_, index) => (
        <SidebarMenuSkeleton key={index} showIcon />
      ))}
    </div>
  );
}

const PLUGINS_SECTIONS: readonly SidePanelSection[] = [
  { id: "teamspaces", label: "Team Folders", Body: TeamFolderRows },
  { id: "workspace", label: "Workspace", Body: WorkspaceRow },
];
