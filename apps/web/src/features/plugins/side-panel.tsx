import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useMemo, type ReactNode } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { PanelRow } from "@otterflo/ui/components/panel-row";
import { Tag } from "@otterflo/ui/components/tag";
import { BookOpen01Icon, ComputerIcon, ConnectIcon, GridViewIcon, HugeiconsIcon, SecurityCheckIcon, Settings02Icon, SquareLock02Icon, ZoomInAreaIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, workspaceRelativePath } from "@/lib/links";
import { mountsQuery } from "@/features/github/api";
import { useLookupsNavCount } from "@/features/lookups/api";
import { lookupsAt } from "@/features/lookups/routes";
import { useRunners } from "@/features/runners/api";
import { runnersAt, runnersPlaceOf } from "@/features/runners/routes";
import { ActivitySidePanel, NewRow, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { PanelError, PanelLoading } from "@/features/side-panel/panel-state";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { useTeamFilter, type TeamFilter, type TeamFilterLink } from "@/features/side-panel/team-filter";
import { TeamFolders, useHasTeamFolders } from "@/features/side-panel/team-folders";
import { skillCatalogQuery, skillPartsQuery } from "@/features/skills/api";
import { skillsCount } from "@/features/skills/catalog";
import { skillsAt } from "@/features/skills/routes";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { connectedApps, type ConnectedItem, itemTag, itemTarget, openItemKey, ownItems, sharedWithEveryone, teamLogos, teamsWithRepos } from "./connected";
import { type DiscoverSearch, discoverAt } from "./discover/routes";
import { iconStrip, stripTitle } from "./panel-groups";
import { ProviderTile } from "./provider-tile";
import { useConnected } from "./use-connected";

/**
 * Plugins' side panel: + Add a custom plugin, then what agents have to work with, each with how much of
 * it there is: what is connected, lookups, skills, and for owners and admins the runners. Under it the team
 * folders with the logos of what only they have, what everyone can use, and this person's own. A click on
 * a team folder shows what it can use on the Connected page.
 */
export function PluginsSidePanel() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const manage = workspace.role !== "member";
  const rest = useRouterState({ select: (state) => workspaceRelativePath(state.location.pathname) });
  const search = useSearch({ strict: false }) as DiscoverSearch;
  const counts = usePanelCounts();
  const opened = useOpened();
  const { chosen } = usePluginTeams();

  return (
    <ActivitySidePanel
      activity="plugins"
      title={<span className="truncate">Plugins</span>}
      menu={(sectionItems) => (
        <>
          <DropdownMenuItem onClick={() => void navigate(BROWSE_ALL)}>
            <HugeiconsIcon icon={GridViewIcon} strokeWidth={1.5} />
            Browse all apps
          </DropdownMenuItem>
          {manage ? (
            <>
              <DropdownMenuItem onClick={() => void navigate(discoverAt.policy())}>
                <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.5} />
                Workspace policy
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void navigate(at.settings("plugins"))}>
                <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.5} />
                Plugin settings
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuSeparator />
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          {/* A server on the web, or one on this computer. The apps of the catalog connect from their own pages. */}
          <NewRow label="Add a custom plugin" selected={rest.startsWith("/plugins/custom/new")} onOpen={() => void navigate(at.newCustomPlugin())} className="mb-2.5" />
          <PinnedRow
            label="Connected"
            note="Apps you signed in to"
            icon={ConnectIcon}
            trailing={counts.connected}
            selected={isConnectedList(rest, search) ? !chosen : opened.elsewhere}
            // With a team folder on, the folder is the place you are at, and not this.
            render={<Link {...discoverAt.discover()} search={CONNECTED} activeOptions={{ exact: true, includeSearch: true }} />}
          />
          <PinnedRow
            label="Built-in Lookups"
            note="Prices, places, companies, social"
            icon={ZoomInAreaIcon}
            trailing={counts.lookups}
            selected={rest.startsWith("/plugins/lookups")}
            render={<Link {...lookupsAt.page()} search={{}} />}
          />
          <PinnedRow label="Skills" note="How-tos your agents follow" icon={BookOpen01Icon} trailing={counts.skills} selected={rest.startsWith("/plugins/skills")} render={<Link {...skillsAt.page()} search={{}} />} />
          {counts.runners ? (
            <PinnedRow
              label="Runners"
              note={counts.runners.off ? `${counts.runners.online} of ${counts.runners.all} online` : "Computers your agents work on"}
              icon={ComputerIcon}
              trailing={counts.runners.all}
              selected={runnersPlaceOf(rest) === "plugins"}
              render={<Link {...runnersAt("plugins").list()} />}
            />
          ) : null}
        </PinnedRows>
      }
      sections={PLUGINS_SECTIONS}
    />
  );
}

/** Every app there is, with nothing filtered. */
export const BROWSE_ALL = { ...discoverAt.discover(), search: {} };

const CONNECTED: DiscoverSearch = { tab: "connected" };

const isConnectedList = (rest: string, search: DiscoverSearch) => rest.replace(/\/$/, "") === "/plugins" && search.tab === "connected";

/** The team folders filter what is connected, from every page of the section. */
export function usePluginTeams(): TeamFilter {
  const navigate = useNavigate();
  const filter = useTeamFilter({ page: discoverAt.discover() });
  // Among all apps there is nothing to filter, so none is on there.
  const listed = (useSearch({ strict: false }) as DiscoverSearch).tab === "connected";
  const chosen = listed ? filter.chosen : null;
  const link = (value: string | null): TeamFilterLink => {
    const to = filter.link(value);
    const search = (): DiscoverSearch => ({ ...CONNECTED, team: value === null || value === chosen ? undefined : value });
    return { ...to, search: search as typeof to.search };
  };
  return { chosen, team: chosen ? filter.team : null, link, choose: (value) => void navigate(link(value)) };
}

/** What the open page is about: a row of its own here, or only the list it is in. */
function useOpened(): { key: string | null; elsewhere: boolean } {
  const { me } = useActiveWorkspace();
  const rest = useRouterState({ select: (state) => workspaceRelativePath(state.location.pathname) });
  const search = useSearch({ strict: false }) as { account?: string };
  const items = useConnected().items;
  return useMemo(() => {
    if (!items) return { key: null, elsewhere: false };
    const key = openItemKey(rest, search, items, me.user.id);
    return { key, elsewhere: key !== null && ![...sharedWithEveryone(items), ...ownItems(items)].some((item) => item.key === key) };
  }, [items, rest, search.account, me.user.id]);
}

/** How much there is of each. Null while it loads, so that nothing says 0 for a moment. */
function usePanelCounts(): { connected: number | null; lookups: number | null; skills: number | null; runners: { online: number; all: number; off: boolean } | null } {
  const { workspace } = useActiveWorkspace();
  const lookups = useLookupsNavCount(workspace.id);
  const { items, complete } = useConnected();
  const parts = useQuery({ ...skillPartsQuery(workspace.id), retry: false }).data;
  const verified = useQuery(skillCatalogQuery(workspace.id)).data;
  // Only owners and admins may ask for them: a member has no row for runners.
  const runners = useRunners(workspace.id, workspace.role);
  const online = runners.runners.filter((runner) => runner.status === "online").length;
  const all = runners.runners.length;
  return {
    connected: items && complete ? connectedApps(items) : null,
    lookups,
    skills: useMemo(() => {
      return parts ? skillsCount(parts.parts.flatMap((part) => part.skills), verified?.skills ?? []).added : null;
    }, [parts, verified]),
    runners: runners.allowed ? { online, all, off: online < all } : null,
  };
}

/** The team folders, each with the logos of what it has and not everyone. */
function PluginTeamFolders() {
  const { workspace } = useActiveWorkspace();
  const { items } = useConnected();
  // The folders with a repository in them: Home's tree asks for the same list.
  const mounts = useQuery({ ...mountsQuery(workspace.id), retry: false }).data;
  const repoTeams = useMemo(() => teamsWithRepos(mounts ?? []), [mounts]);
  const { chosen, link } = usePluginTeams();
  return <TeamFolders filter={{ chosen, link }} logos={(team) => <TeamLogos list={iconStrip(teamLogos(team.id, items ?? [], repoTeams))} />} />;
}

function TeamLogos({ list: { shown, more } }: { list: ReturnType<typeof iconStrip> }): ReactNode {
  return (
    <>
      {shown.map((plugin) => (
        <span key={plugin.provider} className="inline-flex">
          <ProviderTile provider={plugin.provider} group={plugin.group} size={16} />
          {/* Which accounts they are is a click away. Who can't see the logo hears it here. */}
          <span className="sr-only">{stripTitle(plugin)}</span>
        </span>
      ))}
      {more > 0 ? <span className="text-xs text-muted-foreground">+{more}</span> : null}
    </>
  );
}

function SharedAccounts() {
  const { items, failed, retry } = useConnected();
  if (failed) return <PanelError what="what is connected" onRetry={retry} />;
  if (!items) return <PanelLoading rows={2} label="Loading what is connected" />;
  return <AccountRows label="Shared with everyone" items={sharedWithEveryone(items)} />;
}

function OwnAccounts() {
  return <AccountRows label="Private" items={ownItems(useConnected().items ?? [])} />;
}

/** Accounts by their own names, each leading to its page. */
function AccountRows({ label, items }: { label: string; items: readonly ConnectedItem[] }) {
  const manage = useActiveWorkspace().workspace.role !== "member";
  const opened = useOpened();
  return (
    <ul aria-label={label} className="flex flex-col px-2">
      {items.map((item) => {
        const tag = itemTag(item, manage);
        return (
          <li key={item.key}>
            <PanelRow
              label={item.name}
              icon={<ProviderTile provider={item.provider} group={item.group} connectedDatabase={item.kind === "database"} size={16} />}
              count={
                tag ? (
                  <Tag tone={tag.tone} size="row">
                    {tag.label}
                  </Tag>
                ) : null
              }
              selected={item.key === opened.key}
              render={<Link {...itemTarget(item)} />}
            />
          </li>
        );
      })}
    </ul>
  );
}

const PLUGINS_SECTIONS: readonly SidePanelSection[] = [
  { id: "teamspaces", label: "Team Folders", Body: PluginTeamFolders, useVisible: useHasTeamFolders },
  {
    id: "workspace",
    label: "Shared with everyone",
    Body: SharedAccounts,
    useVisible: () => {
      const { items } = useConnected();
      return !items || sharedWithEveryone(items).length > 0;
    },
  },
  {
    id: "yours",
    label: "Private",
    labelIcon: <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-label="Only you" className="size-3 shrink-0" />,
    Body: OwnAccounts,
    useVisible: () => ownItems(useConnected().items ?? []).length > 0,
  },
];
