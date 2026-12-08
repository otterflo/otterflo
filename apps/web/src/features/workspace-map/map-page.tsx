import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowReloadHorizontalIcon,
  ArrowRight01Icon,
  Copy01Icon,
  DatabaseIcon,
  File02Icon,
  FolderGitIcon,
  HugeiconsIcon,
  MapIcon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  Shield01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, nodeAtPath } from "@/lib/tree/tree-state";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { filesStore } from "@/features/files/files-store";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { type MapFolder, mapKeys, workspaceMapMarkdown, workspaceMapQuery } from "./api";
import { agentPreview, audienceLabel, countLabel, folderLine, inTeamOrder, opensByDefault, previewText, subCountLabel } from "./map-lines";

/*
 * The workspace map (W116), open as a tab in Files: every team folder the person can open, what
 * is in it (a line from its own note), how much, and who it's for; the folders of the ones open
 * here; and beside them a short preview of what every agent reads before it starts. Nothing the
 * person can't open is ever in it (contracts/workspace-map.md). It follows the tree: when files
 * change, the map is read again once the API has had time to rebuild it.
 */

/** After a change in the tree, the map is read again this long after, once the API rebuilt it. */
const REFRESH_AFTER_MS = 3_000;

/** The tab on the editor's bar: the map's mark and "Map". */
export function MapFileTab({ active, onSelect, onClose }: { active: boolean; onSelect: () => void; onClose: () => void }) {
  return (
    <FileTab
      active={active}
      icon={<HugeiconsIcon icon={MapIcon} strokeWidth={1.6} aria-hidden className="size-3.5" />}
      label="Map"
      title="The workspace map"
      onSelect={onSelect}
      onClose={onClose}
      closeLabel="Close Map"
    />
  );
}

/** The map page: its bar, its title, the team folders and the agents' preview. */
export function MapTabView() {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const queryClient = useQueryClient();
  const map = useQuery(workspaceMapQuery(workspace.id));
  const { byRoot, order } = useTeamsByRoot();
  const teams = useMemo(() => new Map([...byRoot.values()].map((team) => [team.id, team])), [byRoot]);
  const teamOrder = useMemo(() => order.map((rootId) => byRoot.get(rootId)?.id ?? ""), [order, byRoot]);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());

  // "It updates itself as folders change": a newer tree than the map reads the map again.
  const mapCursor = map.data ? Number(map.data.cursor) : null;
  const treeCursor = tree.cursor ? Number(tree.cursor) : null;
  useEffect(() => {
    if (mapCursor === null || treeCursor === null || treeCursor <= mapCursor || map.isFetching) return;
    const timer = setTimeout(() => void queryClient.invalidateQueries({ queryKey: mapKeys.map(workspace.id) }), REFRESH_AFTER_MS);
    return () => clearTimeout(timer);
  }, [mapCursor, treeCursor, map.isFetching, queryClient, workspace.id]);

  const folders = useMemo(() => inTeamOrder(map.data?.folder.children ?? [], teamOrder), [map.data, teamOrder]);
  const isOpen = (folder: MapFolder) => opensByDefault(folder) !== toggled.has(folder.path);
  const toggle = (folder: MapFolder) =>
    setToggled((previous) => {
      const next = new Set(previous);
      if (next.has(folder.path)) next.delete(folder.path);
      else next.add(folder.path);
      return next;
    });

  /** Shows a folder in the Files tree beside the map: open on the way down, and selected. */
  const reveal = (path: string) => {
    const node = nodeAtPath(tree, path);
    if (!node) return;
    const store = filesStore(workspace.id);
    store.expand([...ancestorsOf(tree, node.id).map((ancestor) => ancestor.id), node.id]);
    store.select(node.id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MapBar workspace={workspace} onRefresh={() => void map.refetch()} />
      {/* Side by side as on the board when there is room (W116); stacked beside a chat. */}
      <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex flex-col gap-5 px-6 pt-7 pb-10 @3xl:px-14">
          <header className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <div className="flex min-w-60 grow flex-col gap-1">
              <h1 className="text-[24px] leading-[30px] font-bold tracking-[-0.015em] text-foreground">Map of {workspace.name}</h1>
              <p className="text-sm text-muted-foreground">What’s in each folder and who it’s for. It updates itself as folders change.</p>
            </div>
            <ul aria-label="What the marks mean" className="flex shrink-0 items-center gap-3.5">
              <Legend icon={<FolderIcon strokeWidth={1.75} className="size-3.5 text-muted-foreground" />} label="Versions and Rewind" />
              <Legend icon={<HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />} label="Kept by git" />
              <Legend icon={<HugeiconsIcon icon={DatabaseIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />} label="Live database" />
            </ul>
          </header>

          <div className="flex min-h-0 grow flex-col gap-6 @3xl:flex-row @3xl:items-start">
            <section aria-label="Team folders" className="flex min-w-0 flex-col rounded-xl border border-border p-2 @3xl:flex-1">
              {map.isPending ? (
                <MapSkeleton />
              ) : map.isError ? (
                <div className="flex flex-col items-start gap-2 px-2.5 py-3 text-xs text-muted-foreground">
                  Can’t load the map.
                  <Button size="sm" variant="outline" onClick={() => void map.refetch()}>
                    Try again
                  </Button>
                </div>
              ) : folders.length === 0 ? (
                <p className="px-2.5 py-3 text-sm text-muted-foreground">No folders here that you can open yet.</p>
              ) : (
                folders.map((folder, index) => (
                  <TeamFolderRow
                    key={folder.path}
                    folder={folder}
                    team={folder.team ? teams.get(folder.team.id) : undefined}
                    open={isOpen(folder)}
                    last={index === folders.length - 1}
                    onToggle={() => {
                      if (folder.children?.length) toggle(folder);
                      reveal(folder.path);
                    }}
                    onReveal={reveal}
                  />
                ))
              )}
            </section>

            <aside className="flex shrink-0 flex-col gap-3.5 @3xl:w-[300px]">
              <AgentsPreview workspaceName={workspace.name} folders={folders} isOpen={isOpen} loading={map.isPending} />
              <FolderNotesCard />
            </aside>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The bar above the page: where it is, and that agents read the same map. */
function MapBar({ workspace, onRefresh }: { workspace: { id: string; name: string; logo?: string | null; color?: string | null }; onRefresh: () => void }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(await workspaceMapMarkdown(workspace.id));
      toast.success("Copied the map agents read");
    } catch {
      toast.error("Couldn’t copy the map");
    }
  };
  return (
    <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border pr-2 pl-4">
      <nav aria-label="Location" className="flex min-w-0 flex-1 items-center gap-1.5">
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} className="size-3.5 rounded-[4px]" />
        <span className="truncate text-xs text-muted-foreground">{workspace.name}</span>
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate text-xs font-medium text-foreground">Map</span>
      </nav>
      <span className="flex shrink-0 items-center gap-1.5">
        <AgentTile size="xs" />
        <span className="text-xs text-muted-foreground">Agents read this same map before they start</span>
      </span>
      <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />}>
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onClick={() => void copy()}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
            Copy the map agents read
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onRefresh}>
            <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
            Refresh
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Legend({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <li className="flex items-center gap-[5px] text-xs text-muted-foreground">
      {icon}
      {label}
    </li>
  );
}

/** A team folder: its square, its name and line, its count and who it's for; its folders when open. */
function TeamFolderRow({
  folder,
  team,
  open,
  last,
  onToggle,
  onReveal,
}: {
  folder: MapFolder;
  team: Team | undefined;
  open: boolean;
  last: boolean;
  onToggle: () => void;
  onReveal: (path: string) => void;
}) {
  const children = folder.children ?? [];
  const showChildren = open && children.length > 0;
  const audience = audienceLabel(team);
  return (
    <div className={cn("flex flex-col", !last && "border-b border-border")}>
      <button
        type="button"
        aria-expanded={children.length > 0 ? showChildren : undefined}
        onClick={onToggle}
        className={cn(
          "flex items-center gap-3 rounded-md px-2.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
          showChildren ? "pt-[9px] pb-1.5" : "py-[9px]",
        )}
      >
        <TeamFolderSquare team={team ?? { color: "indigo" }} size={28} />
        <span className="flex min-w-0 grow flex-col gap-px">
          <span className="truncate text-[15px] leading-[22px] font-semibold text-foreground">{folder.name}</span>
          <span className="truncate text-sm text-muted-foreground">{folderLine(folder)}</span>
        </span>
        <span className="w-[70px] shrink-0 text-right text-xs text-muted-foreground">{countLabel(folder)}</span>
        <span className="flex h-[22px] w-24 shrink-0 items-center justify-center rounded-[5px] bg-muted px-[7px]">
          <span className="truncate text-xs text-foreground">{audience ?? folder.team?.name ?? ""}</span>
        </span>
      </button>
      {showChildren ? (
        <div className="flex flex-col pr-2.5 pb-2 pl-6">
          <ul className="flex flex-col border-l-[1.5px] border-border pl-3.5">
            {children.map((child) => (
              <li key={child.path}>
                <button
                  type="button"
                  onClick={() => onReveal(child.path)}
                  className="flex w-full items-center gap-2.5 rounded-sm py-1.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {child.repo ? (
                    <HugeiconsIcon icon={FolderGitIcon} strokeWidth={1.5} aria-label="Kept by git" className="size-[18px] shrink-0 text-foreground" />
                  ) : (
                    <FolderIcon className="size-[18px] shrink-0 text-muted-foreground" />
                  )}
                  <span className="w-16 shrink-0 truncate text-sm font-semibold text-foreground">{child.name}</span>
                  <span className="min-w-0 grow truncate text-sm text-muted-foreground">{folderLine(child)}</span>
                  {child.repo ? (
                    <span className="shrink-0 font-mono text-2xs leading-4 text-muted-foreground">
                      {child.repo.repo}
                      {child.repo.defaultBranch ? ` · ${child.repo.defaultBranch}` : ""}
                    </span>
                  ) : (
                    <span className="shrink-0 text-xs text-muted-foreground">{subCountLabel(child)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** "What every agent reads first": a short, monospaced preview of the same map. */
function AgentsPreview({
  workspaceName,
  folders,
  isOpen,
  loading,
}: {
  workspaceName: string;
  folders: readonly MapFolder[];
  isOpen: (folder: MapFolder) => boolean;
  loading: boolean;
}) {
  const lines = agentPreview(folders, isOpen);
  return (
    <section aria-label="What every agent reads first" className="flex min-h-0 flex-col overflow-clip rounded-xl border border-border">
      <header className="flex items-center gap-2 border-b border-border bg-sidebar px-3 py-2.5">
        <AgentTile size="sm" />
        <h2 className="grow text-sm font-semibold text-foreground">What every agent reads first</h2>
      </header>
      <div className="overflow-x-auto bg-background p-3">
        {loading ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton className="h-2.5 w-20" />
            <Skeleton className="h-2.5 w-56" />
            <Skeleton className="h-2.5 w-48" />
          </div>
        ) : (
          <pre className="font-mono text-[11px] leading-[18px] whitespace-pre text-foreground">
            {`${workspaceName}/`}
            {lines.map((line, index) => {
              const { lead, detail } = previewText(line);
              return (
                <span key={index}>
                  {"\n"}
                  <span className={cn(line.tone === "repo" && "text-primary")}>{lead}</span>
                  <span className={cn(line.tone === "repo" && "text-primary", line.tone === "database" && "text-[#4169E1]")}>{detail}</span>
                </span>
              );
            })}
          </pre>
        )}
      </div>
      <footer className="flex items-center gap-1.5 border-t border-border px-3 py-2">
        <HugeiconsIcon icon={Shield01Icon} strokeWidth={2} aria-hidden className="size-[13px] shrink-0 text-muted-foreground" />
        <span className="text-xs text-muted-foreground">Each agent sees only folders it may open</span>
      </footer>
    </section>
  );
}

/** Where each line comes from. */
function FolderNotesCard() {
  return (
    <section aria-label="Folder notes" className="flex flex-col gap-2.5 rounded-xl border border-border p-3">
      <header className="flex items-center gap-2">
        <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-foreground" />
        <h2 className="grow text-sm font-semibold text-foreground">Folder notes</h2>
      </header>
      <p className="text-xs leading-[17px] text-muted-foreground">Each line comes from the folder’s own note. Repos use their README.</p>
      <div className="flex items-center gap-1.5">
        <span className="flex h-[22px] items-center gap-1 rounded-[5px] bg-muted px-[7px] text-xs text-foreground">
          <HugeiconsIcon icon={File02Icon} strokeWidth={2} aria-hidden className="size-3" />
          Folder note
        </span>
        <span className="flex h-[22px] items-center rounded-[5px] bg-muted px-[7px] text-xs text-foreground">README</span>
      </div>
    </section>
  );
}

function MapSkeleton() {
  return (
    <div className="flex flex-col" aria-busy="true" aria-label="Loading the map">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className={cn("flex items-center gap-3 px-2.5 py-[9px]", index < 3 && "border-b border-border")}>
          <Skeleton className="size-7 rounded-[7px]" />
          <div className="flex grow flex-col gap-1.5">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-2.5 w-64" />
          </div>
          <Skeleton className="h-2.5 w-12" />
          <Skeleton className="h-[22px] w-24 rounded-[5px]" />
        </div>
      ))}
    </div>
  );
}
