import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, StarIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import { displayName } from "@/features/files/display-name";
import { favoriteTarget } from "./favorite-target";
import { useFavoriteActions, useFavorites } from "./favorites";

/**
 * The star in a page's header (contracts/side-panel.md, "Starring"): adds the open file, design
 * or project to Favorites, or takes it out. Filled while it is one.
 */
export function FavoriteStar({ node, className }: { node: TreeNode; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const { isFavorite } = useFavorites(workspace.id);
  const actions = useFavoriteActions(workspace.id);
  const target = favoriteTarget(node, state);
  if (!target) return null;
  const starred = isFavorite({ kind: "node", id: target.id });
  const label = starred ? "Remove from Favorites" : "Add to Favorites";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={starred}
            className={className}
            onClick={() => actions.toggle({ kind: "node", id: target.id, name: displayName(target, state) }, starred)}
          />
        }
      >
        <HugeiconsIcon icon={StarIcon} strokeWidth={1.5} className={cn("size-3.5", starred && "fill-primary text-primary")} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
