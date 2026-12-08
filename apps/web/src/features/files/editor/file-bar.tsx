import { Fragment, type ReactNode } from "react";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { ArrowRight01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, type TreeNode } from "@/lib/tree/tree-state";
import { displayName, fileRole } from "../display-name";
import { TeamFolderSquare } from "../file-icon";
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
 * back button); with `onAncestor`, the folders are links (Design's way to a folder in Files).
 * Folders are named as Files names them: a team's `projects` folder reads "Projects".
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
  const chain = ancestorsOf(state, node.id);
  return (
    <div className={cn("flex h-8 shrink-0 items-center gap-1.5", className)}>
      {leading}
      <nav aria-label="File location" className="flex min-w-0 flex-1 items-center gap-1.5">
        {chain.map((ancestor, index) => (
          <Fragment key={ancestor.id}>
            {index === 0 ? <TeamFolderSquare team={byRoot.get(ancestor.id) ?? { color: "indigo" }} size={14} /> : <ItemIcon nodeId={ancestor.id} size="xs" fallback={null} />}
            {onAncestor ? (
              <button
                type="button"
                title={`Show ${displayName(ancestor, state)} in Files`}
                onClick={() => onAncestor(ancestor)}
                className="truncate rounded-sm text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4"
              >
                {displayName(ancestor, state)}
              </button>
            ) : (
              <span className="truncate text-xs text-muted-foreground">{displayName(ancestor, state)}</span>
            )}
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </Fragment>
        ))}
        <ItemIcon nodeId={iconNodeId(node, fileRole(node, state))} size="xs" fallback={null} />
        <span className="truncate text-xs font-medium text-foreground">{displayName(node, state)}</span>
        <FavoriteStar node={node} className="-ml-0.5" />
      </nav>
      <div className="flex shrink-0 items-center gap-2">{trailing}</div>
    </div>
  );
}
