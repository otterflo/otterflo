import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Spinner } from "@otterflo/ui/components/spinner";
import { ArrowRight01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useOpenItem } from "@/shell/use-open-item";
import { ancestorsOf, type TreeNode } from "@/lib/tree/tree-state";
import { displayName, fileRole } from "../display-name";
import { FolderIcon, TeamFolderSquare } from "../file-icon";
import { useTeamsByRoot } from "../use-teams";
import { FavoriteStar } from "@/features/side-panel/favorite-star";

/*
 * The bar above an open file (W04, W64): where the file is, and at the right its save state and
 * the controls of its view. The editor panel and the design canvas both use it.
 */

/** W64 and W67's save state: "Saved", "Saving…", or "Not saved" with a retry. */
export function SaveStatus({ status, onRetry }: { status: "saved" | "saving" | "unsaved"; onRetry?: () => void }) {
  if (status === "saving")
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
        <Spinner variant="current" className="size-3" aria-hidden />
        Saving…
      </span>
    );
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
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground" role="status">
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      Saved
    </span>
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
  const chain = ancestorsOf(state, node.id);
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
      fileIcon={<ItemIcon nodeId={iconNodeId(node, fileRole(node, state))} size="xs" fallback={null} />}
      afterName={<FavoriteStar node={node} className="-ml-0.5" />}
      className={className}
    />
  );
}

/**
 * Which folders show, by whether the whole trail fits: all of them, or, when it doesn't and there
 * are folders between, the team folder, "…" for the middle ones and the last folder.
 */
export function breadcrumbParts<T>(chain: readonly T[], fits: boolean): { first: T[]; hidden: T[]; last: T[] } {
  if (fits || chain.length < 3) return { first: [...chain], hidden: [], last: [] };
  return { first: [chain[0]!], hidden: chain.slice(1, -1), last: [chain[chain.length - 1]!] };
}

/**
 * The trail itself. When it doesn't fit, the middle folders fold into "…", a menu of them, so the
 * team folder, the last folder and the file stay readable ("Fernway › … › docs › Launch plan.md").
 * If even that is too wide, the folders give way before the file's name does.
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
  /** The file's own icon, before its name. */
  fileIcon?: ReactNode;
  /** After the name: the Favorites star. */
  afterName?: ReactNode;
  className?: string;
}) {
  const nav = useRef<HTMLElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  const key = chain.map((each) => each.id).join("/") + `/${name}`;

  // The whole trail is measured off screen, so it folds and unfolds as the pane changes width.
  useLayoutEffect(() => {
    const box = nav.current;
    const measure = full.current;
    if (!box || !measure) return;
    const check = () => setFits(measure.scrollWidth <= box.clientWidth + 0.5);
    check();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(box);
    return () => observer.disconnect();
  }, [key]);

  const parts = breadcrumbParts(chain, fits);
  const separator = <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
  const crumb = (ancestor: TreeNode, weight: string) => (
    <>
      {ancestor !== chain[0] ? <ItemIcon nodeId={ancestor.id} size="xs" fallback={null} /> : null}
      {link(ancestor, weight)}
    </>
  );
  const link = (ancestor: TreeNode, weight: string) =>
    onAncestor ? (
      <button
        type="button"
        title={`Show ${labelOf(ancestor)} in Files`}
        onClick={() => onAncestor(ancestor)}
        className={cn(
          "min-w-0 truncate rounded-sm text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4",
          weight,
        )}
      >
        {labelOf(ancestor)}
      </button>
    ) : (
      <span title={labelOf(ancestor)} className={cn("min-w-0 truncate text-xs text-muted-foreground", weight)}>
        {labelOf(ancestor)}
      </span>
    );
  const shown = [...parts.first, ...parts.last];
  const lastFolder = shown[shown.length - 1];

  return (
    <div className={cn("relative flex h-8 shrink-0 items-center gap-1.5", className)}>
      {leading}
      <nav ref={nav} aria-label="File location" className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        {team && chain.length > 0 ? <TeamFolderSquare team={team} size={14} /> : null}
        {parts.first.map((ancestor) => (
          <Fragment key={ancestor.id}>
            {crumb(ancestor, ancestor === lastFolder ? "shrink-[2]" : "shrink-[4]")}
            {separator}
          </Fragment>
        ))}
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
        {parts.last.map((ancestor) => (
          <Fragment key={ancestor.id}>
            {crumb(ancestor, "shrink-[2]")}
            {separator}
          </Fragment>
        ))}
        {fileIcon}
        <span title={name} className="min-w-[6ch] shrink truncate text-xs font-medium text-foreground">
          {name}
        </span>
        {afterName}
      </nav>
      {/* The whole trail at its natural width, to see whether it fits. */}
      <div ref={full} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 flex w-max items-center gap-1.5 whitespace-nowrap">
        {team && chain.length > 0 ? <span className="size-3.5 shrink-0" /> : null}
        {chain.map((ancestor) => (
          <Fragment key={ancestor.id}>
            <span className="text-xs">{labelOf(ancestor)}</span>
            <span className="size-3.5 shrink-0" />
          </Fragment>
        ))}
        {fileIcon ? <span className="size-3.5 shrink-0" /> : null}
        <span className="text-xs font-medium">{name}</span>
        {afterName ? <span className="size-6 shrink-0" /> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{trailing}</div>
    </div>
  );
}
