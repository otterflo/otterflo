import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarTitle,
} from "@otterflo/ui/components/sidebar";
import { Tree, TreeAgentWorking, TreeRow } from "@otterflo/ui/components/tree";
import {
  Alert02Icon,
  ArrowReloadHorizontalIcon,
  ChartLineData01Icon,
  CodeIcon,
  DashboardSquare01Icon,
  Database01Icon,
  Home01Icon,
  HugeiconsIcon,
  Mail01Icon,
  Megaphone01Icon,
  MoreHorizontalIcon,
  PuzzleIcon,
  ShoppingBag01Icon,
  UserGroupIcon,
  UserIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { pendingApprovalsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, workspaceRelativePath } from "@/lib/links";
import { isStringArray, useStoredState } from "@/lib/local-storage";
import { sourcesQuery } from "@/features/sources/api";
import { onTreeKeys, SourceRows } from "@/features/sources/side-panel";
import { activityQuery, catalogQuery, pluginsQuery } from "./api";
import { AddPluginMenu, useConnecting } from "./connecting";
import { canOpen, rowTitle, statusNote } from "./format";
import { categoryCounts, pluginTarget } from "./home";
import { ProviderTile } from "./provider-tile";
import type { Plugin, PluginGroup } from "./types";

/** Each group's icon on Browse's rows. */
export const GROUP_ICONS: Record<PluginGroup, IconSvgElement> = {
  email: Mail01Icon,
  dev_and_chat: CodeIcon,
  social: UserGroupIcon,
  ads: Megaphone01Icon,
  analytics: ChartLineData01Icon,
  commerce: ShoppingBag01Icon,
  files_and_data: Database01Icon,
  more: PuzzleIcon,
};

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
 * The Plugins side panel (W142): Home; each connected plugin, with the halftone sea while a run
 * uses it, how many changes wait for the person, and a warning when it needs attention (a
 * database opens to its tables); then Browse, the catalog's groups with how many each.
 */
export function PluginsSidePanel() {
  const { workspace, me } = useActiveWorkspace();
  const navigate = useNavigate();
  const manage = workspace.role !== "member";
  const plugins = useQuery(pluginsQuery(workspace.id));
  const catalog = useQuery(catalogQuery(workspace.id));
  const activity = useQuery(activityQuery(workspace.id));
  const sources = useQuery(sourcesQuery(workspace.id));
  const waiting = useWaitingByAccount(workspace.id);
  const { start, dialogs } = useConnecting();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const rest = workspaceRelativePath(pathname);
  const search = useSearch({ strict: false }) as { category?: string; table?: string };
  const params = useParams({ strict: false }) as { source?: string; account?: string };
  const openId = idFromSlug(params.account) ?? idFromSlug(params.source);
  const onGithub = rest === "/plugins/github";
  const home = rest === "/plugins" && !search.category;
  const live = useMemo(() => new Set((activity.data?.plugins ?? []).filter((plugin) => plugin.live).map((plugin) => plugin.id)), [activity.data]);
  const counts = categoryCounts(catalog.data?.entries ?? []);
  const [expanded, setExpanded] = useStoredState<string[]>(`otterflo.${workspace.id}.sources.expanded`, [], isStringArray);
  const open = new Set(expanded);

  // The database open on the right opens in the tree, once, as it is opened.
  useEffect(() => {
    const id = idFromSlug(params.source);
    if (id) setExpanded((previous) => (previous.includes(id) ? previous : [...previous, id]));
  }, [params.source, setExpanded]);

  return (
    <>
      <SidebarHeader>
        <SidebarTitle>
          Plugins
          <span className="flex items-center gap-0.5">
            <AddPluginMenu onConnect={start} />
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />}>
                <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  onClick={() => {
                    void plugins.refetch();
                    void catalog.refetch();
                    void activity.refetch();
                  }}
                >
                  <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
                  Refresh
                </DropdownMenuItem>
                {manage ? <DropdownMenuItem onClick={() => void navigate(at.settings("plugins"))}>Plugin settings</DropdownMenuItem> : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        </SidebarTitle>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={home} render={<Link {...at.plugins()} search={{}} />}>
                <HugeiconsIcon icon={Home01Icon} strokeWidth={1.5} />
                <span className="min-w-0 flex-1 truncate">Home</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Connected</SidebarGroupLabel>
          {plugins.isPending ? (
            <SidebarMenu aria-busy="true" aria-label="Loading plugins">
              {Array.from({ length: 3 }, (_, index) => (
                <SidebarMenuSkeleton key={index} showIcon />
              ))}
            </SidebarMenu>
          ) : plugins.isError ? (
            <div className="flex flex-col items-start gap-2 px-2 pt-1 text-xs text-muted-foreground">
              Can't load the plugins.
              <Button size="sm" variant="outline" onClick={() => void plugins.refetch()}>
                Try again
              </Button>
            </div>
          ) : plugins.data.length === 0 ? (
            <p className="px-2 pt-1 text-xs text-muted-foreground">Nothing connected yet.</p>
          ) : (
            <Tree aria-label="Connected plugins" onKeyDown={onTreeKeys}>
              {plugins.data.map((plugin, index) => {
                const source = plugin.kind === "database" ? sources.data?.find((candidate) => candidate.id === plugin.id) : undefined;
                if (source) {
                  return (
                    <SourceRows
                      key={plugin.id}
                      source={source}
                      depth={0}
                      manage={manage}
                      expanded={open.has(source.id)}
                      selected={openId === source.id && !search.table}
                      selectedTable={openId === source.id ? (search.table ?? null) : null}
                      focusable={openId ? openId === source.id : index === 0}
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
                    selected={plugin.kind === "github" ? onGithub : openId === plugin.id}
                    focusable={openId ? openId === plugin.id : index === 0}
                    live={live.has(plugin.id)}
                    waiting={waiting.get(plugin.id) ?? 0}
                  />
                );
              })}
            </Tree>
          )}
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Browse</SidebarGroupLabel>
          <SidebarMenu>
            {catalog.isPending ? (
              Array.from({ length: 4 }, (_, index) => <SidebarMenuSkeleton key={index} showIcon />)
            ) : (
              <>
                <BrowseRow label="All" icon={DashboardSquare01Icon} count={counts.all} active={rest === "/plugins" && search.category === "all"} category="all" />
                {counts.groups.map((group) => (
                  <BrowseRow key={group.id} label={group.title} icon={GROUP_ICONS[group.id]} count={group.count} active={rest === "/plugins" && search.category === group.id} category={group.id} />
                ))}
              </>
            )}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      {dialogs}
    </>
  );
}

function BrowseRow({ label, icon, count, active, category }: { label: string; icon: IconSvgElement; count: number; active: boolean; category: PluginGroup | "all" }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={active} render={<Link {...at.plugins()} search={{ category }} />}>
        <HugeiconsIcon icon={icon} strokeWidth={1.5} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums group-data-active/menu-button:text-tint-foreground">{count}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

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
      icon={<ProviderTile provider={plugin.provider} name={plugin.providerName} size={16} />}
      trailing={trailing}
      title={note ? `${rowTitle(plugin)} · ${note.text}` : rowTitle(plugin)}
      className={cn(!openable && "text-muted-foreground")}
      render={openable ? <Link {...pluginTarget(plugin)} search={{}} /> : undefined}
    >
      {plugin.kind === "database" ? plugin.name : rowTitle(plugin)}
    </TreeRow>
  );
}
