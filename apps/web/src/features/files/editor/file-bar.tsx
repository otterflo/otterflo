import { createContext, Fragment, use, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowRight01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useOpenItem } from "@/shell/use-open-item";
import { ancestorsOf, type TreeNode } from "@/lib/tree/tree-state";
import { useTaskFiles } from "@/features/tasks/task-files";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { displayName, fileRole } from "../display-name";
import { FolderIcon, TeamFolderSquare } from "../file-icon";
import { NodeIcon } from "../node-icon";
import { useTeamsByRoot } from "../use-teams";
import { FavoriteStar } from "@/features/side-panel/favorite-star";

/*
 * The bar above every open file (First Light, "File header (unified)"): one bar, the same slots in
 * the same order for every kind of file. At the left, where the file is: the team folder's mark,
 * its folders, the file's icon, its name and the Favorites star. At the right: who's here, the
 * save state, the view switch, the file kind's one action, Ask about this file, and ···. Only the
 * view names and the one action change from kind to kind. The editor panel, the design canvas,
 * a task's page and a project's Overview all draw it.
 */

/** Below this width the bar is narrow (beside a chat): Saved is a check, actions are icons. The `@max-[640px]` container queries say the same. */
export const NARROW_BAR = 640;

/** The slots at the right, in their one order. */
export const FILE_BAR_SLOTS = ["presence", "saved", "viewSwitch", "action", "ask", "more"] as const;
export type FileBarSlot = (typeof FILE_BAR_SLOTS)[number];
export type FileBarSlots = Partial<Record<FileBarSlot, ReactNode>>;

/** Whether the bar around is narrow: the controls' tooltips name what a narrow bar draws as an icon. */
const NarrowBarContext = createContext(false);
export const useNarrowBar = () => use(NarrowBarContext);

/** The nearest container (CSS container queries) around `element`: the bar, or the page header it sits in. */
function nearestContainer(element: Element | null): Element | null {
  for (let at = element?.parentElement ?? null; at; at = at.parentElement) {
    const type = getComputedStyle(at).containerType;
    if (type && type !== "normal") return at;
  }
  return null;
}

/** Whether the container the controls sit in is narrower than `NARROW_BAR`, as its container queries see it. */
function useMeasuredNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const container = nearestContainer(ref.current);
    if (!container) return;
    const check = () => setNarrow(container.clientWidth < NARROW_BAR);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(container);
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
}

/**
 * The right side of the bar, in its one order: who's here, the save state, the view switch, the
 * kind's one action, then Ask and ··· together. A slot with nothing to show takes no room. A page
 * with a header of its own (a task's page, a project's Overview) puts these in it.
 */
export function FileBarControls({ className, ...slots }: FileBarSlots & { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const narrow = useMeasuredNarrow(ref);
  const slot = (name: FileBarSlot) =>
    slots[name] ? (
      <span data-file-bar-slot={name} className="contents">
        {slots[name]}
      </span>
    ) : null;
  return (
    <NarrowBarContext value={narrow}>
      <div ref={ref} data-slot="file-bar-controls" className={cn("flex shrink-0 items-center gap-2.5", className)}>
        {slot("presence")}
        {slot("saved")}
        {slot("viewSwitch")}
        {slot("action")}
        {slots.ask || slots.more ? (
          <div className="flex items-center gap-0.5">
            {slot("ask")}
            {slot("more")}
          </div>
        ) : null}
      </div>
    </NarrowBarContext>
  );
}

/**
 * W64 and W67's save state: "Saved", "Saving…", or "Not saved" with a retry. In a narrow bar
 * (beside a chat) "Saved" and "Saving…" are their marks only, named in a tooltip.
 */
export function SaveStatus({ status, onRetry }: { status: "saved" | "saving" | "unsaved"; onRetry?: () => void }) {
  const narrow = useNarrowBar();
  if (status === "unsaved")
    return (
      <span className="flex items-center gap-1.5 text-xs text-warning" role="status">
        Not saved
        {onRetry ? (
          <Button size="sm" variant="ghost" onClick={onRetry}>
            Retry
          </Button>
        ) : null}
      </span>
    );
  const label = status === "saving" ? "Saving…" : "Saved";
  return (
    <Tooltip disabled={!narrow}>
      <TooltipTrigger render={<span role="status" className="flex h-7 items-center gap-1 text-xs text-muted-foreground" />}>
        {status === "saving" ? (
          <Spinner variant="current" className="size-3" aria-hidden />
        ) : (
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        )}
        <span className="@max-[640px]:sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Where the file is: its team folder, its folders, its name. `leading` goes before it (Design's
 * back button); with `onAncestor`, the folders are links (Design's way to a folder in Files),
 * else a hidden folder opens in Files' tree. Folders are named as Files names them: a team's
 * `projects` folder reads "Projects".
 */
export function Breadcrumb({
  node,
  leading,
  trailing,
  onAncestor,
  className,
}: {
  node: TreeNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onAncestor?: (folder: TreeNode) => void;
  className?: string;
}) {
  const state = useTreeState();
  const { byRoot } = useTeamsByRoot();
  const opener = useOpenItem();
  const taskFiles = useTaskFiles();
  const chain = ancestorsOf(state, node.id);
  const role = fileRole(node, state);
  return (
    <BreadcrumbView
      chain={chain}
      team={chain[0] ? (byRoot.get(chain[0].id) ?? { color: "indigo" }) : null}
      name={displayName(node, state)}
      leading={leading}
      trailing={trailing}
      onAncestor={onAncestor}
      onHidden={(folder) => (onAncestor ? onAncestor(folder) : opener.openNode(folder.id, { name: folder.name }))}
      labelOf={(folder) => displayName(folder, state)}
      // A project's folder shows the project's mark, as the tree does (First Light, "File header (unified)").
      folderIcon={(folder) => <ItemIcon nodeId={folder.id} size="xs" fallback={fileRole(folder, state) === "projectFolder" ? <ProjectIcon size="xs" /> : null} />}
      // Its own icon, else its kind's (a task's status, as its tab shows it).
      fileIcon={
        <ItemIcon
          nodeId={iconNodeId(node, role)}
          size="xs"
          fallback={<NodeIcon nodeId={node.id} name={node.name} mediaType={node.mediaType} role={role} status={role === "task" ? taskFiles.taskOf(node)?.status : null} strokeWidth={1.75} className="size-3.5 shrink-0" />}
        />
      }
      afterName={<FavoriteStar node={node} className="-ml-0.5" />}
      className={className}
    />
  );
}

/**
 * How far the trail folds when it doesn't fit: not at all; the middle folders into "…"; or, when
 * even then the name would have less than its minimum, the last folder too, so only the team
 * folder stays beside the name (the narrow bars in First Light, "File header (unified)").
 */
export type TrailFold = "none" | "middle" | "all";

/** Which folders show at a fold: `first`, then "…" for `hidden`, then `last`. */
export function breadcrumbParts<T>(chain: readonly T[], fold: TrailFold): { first: T[]; hidden: T[]; last: T[] } {
  if (fold === "none" || chain.length < 2) return { first: [...chain], hidden: [], last: [] };
  if (fold === "all") return { first: [chain[0]!], hidden: chain.slice(1), last: [] };
  if (chain.length < 3) return { first: [...chain], hidden: [], last: [] };
  return { first: [chain[0]!], hidden: chain.slice(1, -1), last: [chain[chain.length - 1]!] };
}

/** The room the name keeps before the last folder folds too (about 16 characters). */
export const MIN_NAME_WIDTH = 120;

/** What is left of the name, at the very least, before the team folder's name truncates too. */
export const SQUEEZED_NAME_WIDTH = 48;

/**
 * The fold for the room there is, from the trail's widths: `full` with every folder, `folded`
 * with the middle folders as "…", and `name` the file name's own width. The middle folders fold
 * first; then the name gives way, down to `minName`; only then does the last folder fold.
 */
export function trailFold({ available, full, folded, name }: { available: number; full: number; folded: number; name: number }, minName = MIN_NAME_WIDTH): TrailFold {
  if (full <= available + 0.5) return "none";
  if (folded - name + Math.min(name, minName) <= available + 0.5) return "middle";
  return "all";
}

/**
 * Whether the folders' names may truncate: only when even the team folder alone (`all`, the trail
 * at its last fold) leaves the name less than a few characters. Until then they keep their whole
 * name (up to 160px): a folder that may shrink at all shows an ellipsis for the smallest squeeze.
 */
export function foldersSqueezed({ available, all, name }: { available: number; all: number; name: number }): boolean {
  return all - name + Math.min(name, SQUEEZED_NAME_WIDTH) > available + 0.5;
}

/**
 * The bar with the trail. When the trail doesn't fit, the middle folders fold into "…", a menu of
 * them, so the team folder, the last folder and the file's name stay readable ("Fernway › … ›
 * docs › Launch plan.md"). Then the name truncates; the folders give way only after it ("Coppervale
 * › … › Tasks › COPV-18 Write the…"). Each folder is cut at 160px.
 */
export function BreadcrumbView({
  chain,
  team,
  name,
  leading,
  trailing,
  onAncestor,
  onHidden,
  labelOf = (folder) => folder.name,
  folderIcon = (folder) => <ItemIcon nodeId={folder.id} size="xs" fallback={null} />,
  fileIcon = null,
  afterName = null,
  className,
}: {
  chain: readonly TreeNode[];
  team: Parameters<typeof TeamFolderSquare>[0]["team"] | null;
  name: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  onAncestor?: (folder: TreeNode) => void;
  onHidden?: (folder: TreeNode) => void;
  /** A folder's name as Files shows it ("Projects" for a team's `projects`). */
  labelOf?: (folder: TreeNode) => string;
  /** A folder's mark before its name (not the team folder's): its own icon, or a project's. */
  folderIcon?: (folder: TreeNode) => ReactNode;
  /** The file's own icon, before its name. */
  fileIcon?: ReactNode;
  /** After the name: the Favorites star. */
  afterName?: ReactNode;
  className?: string;
}) {
  const nav = useRef<HTMLElement>(null);
  const fullRow = useRef<HTMLDivElement>(null);
  const foldedRow = useRef<HTMLDivElement>(null);
  const allRow = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const [fold, setFold] = useState<TrailFold>("none");
  const [squeezed, setSqueezed] = useState(false);
  const [nameWidth, setNameWidth] = useState(0);
  const key = chain.map((each) => each.id).join("/") + `/${name}`;

  // The trail is measured off screen, whole and at each fold, so it folds and unfolds as the pane changes width.
  useLayoutEffect(() => {
    const box = nav.current;
    const rows = [fullRow.current, foldedRow.current, allRow.current];
    const named = nameRef.current;
    if (!box || !named || rows.some((row) => !row)) return;
    const [full, folded, all] = rows as HTMLDivElement[];
    const check = () => {
      const widths = { available: box.clientWidth, full: full!.scrollWidth, folded: folded!.scrollWidth, all: all!.scrollWidth, name: named.getBoundingClientRect().width };
      setFold(trailFold(widths));
      setSqueezed(foldersSqueezed(widths));
      setNameWidth(widths.name);
    };
    check();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(box);
    // The rows change size too when the font arrives.
    for (const row of rows) observer.observe(row!);
    return () => observer.disconnect();
  }, [key]);

  const parts = breadcrumbParts(chain, fold);
  // Folders keep their whole names (cut at 160px) until the name is down to its last characters.
  const crumbSize = squeezed ? "min-w-0 max-w-40 shrink" : "max-w-40 shrink-0";
  const separator = <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
  const label = (ancestor: TreeNode) =>
    onAncestor ? (
      <button
        type="button"
        title={`Show ${labelOf(ancestor)} in Files`}
        onClick={() => onAncestor(ancestor)}
        className={cn(
          "truncate rounded-sm text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4",
          crumbSize,
        )}
      >
        {labelOf(ancestor)}
      </button>
    ) : (
      <span title={labelOf(ancestor)} className={cn("truncate text-xs text-muted-foreground", crumbSize)}>
        {labelOf(ancestor)}
      </span>
    );
  const crumb = (ancestor: TreeNode) => (
    <Fragment key={ancestor.id}>
      {ancestor !== chain[0] ? folderIcon(ancestor) : null}
      {label(ancestor)}
      {separator}
    </Fragment>
  );
  // The rows measured: what the bar would show, with no room limit.
  const measured = (folders: { first: TreeNode[]; hidden: TreeNode[]; last: TreeNode[] }, ref: RefObject<HTMLDivElement | null>, named?: RefObject<HTMLSpanElement | null>) => (
    <div ref={ref} aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 flex w-max items-center gap-1.5 whitespace-nowrap">
      {team && chain.length > 0 ? <span className="size-3.5 shrink-0" /> : null}
      {[...folders.first, ...folders.last].map((ancestor, index) => (
        <Fragment key={ancestor.id}>
          {index === folders.first.length && folders.hidden.length ? (
            <>
              <span className="px-1 text-xs">…</span>
              <span className="size-3.5 shrink-0" />
            </>
          ) : null}
          {ancestor !== chain[0] ? folderIcon(ancestor) : null}
          <span className="max-w-40 truncate text-xs">{labelOf(ancestor)}</span>
          <span className="size-3.5 shrink-0" />
        </Fragment>
      ))}
      {fileIcon ? <span className="size-3.5 shrink-0" /> : null}
      <span ref={named} className="text-xs font-medium">
        {name}
      </span>
      {afterName ? <span className="size-6 shrink-0" /> : null}
    </div>
  );

  return (
    <div className={cn("@container/file-bar relative flex h-10 shrink-0 items-center gap-1.5", className)}>
      {leading}
      <nav ref={nav} aria-label="File location" className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        {team && chain.length > 0 ? <TeamFolderSquare team={team} size={14} /> : null}
        {parts.first.map(crumb)}
        {parts.hidden.length ? (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={`${parts.hidden.length === 1 ? "1 more folder" : `${parts.hidden.length} more folders`}`}
                    className="shrink-0 rounded-sm px-1 text-xs text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground"
                  />
                }
              >
                …
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-48">
                {parts.hidden.map((folder) => (
                  <DropdownMenuItem key={folder.id} onClick={() => onHidden?.(folder)}>
                    <FolderIcon />
                    <span className="truncate">{labelOf(folder)}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {separator}
          </>
        ) : null}
        {parts.last.map(crumb)}
        {fileIcon}
        {/* The name gives way before the folders: it truncates while they keep their names, and keeps a few characters when they give way too. */}
        <span
          title={name}
          style={squeezed ? { minWidth: Math.min(nameWidth, SQUEEZED_NAME_WIDTH) } : undefined}
          className={cn("min-w-0 truncate text-xs font-medium text-foreground", squeezed && "shrink-[1000]")}
        >
          {name}
        </span>
        {afterName}
      </nav>
      {measured(breadcrumbParts(chain, "none"), fullRow)}
      {measured(breadcrumbParts(chain, "middle"), foldedRow, nameRef)}
      {measured(breadcrumbParts(chain, "all"), allRow)}
      {trailing}
    </div>
  );
}
