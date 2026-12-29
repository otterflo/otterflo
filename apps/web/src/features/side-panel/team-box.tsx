import type { DragEvent, ReactNode } from "react";
import { TeamBox } from "@otterflo/ui/components/team-box";
import { cn } from "@otterflo/ui/lib/utils";
import { teamLook, teamVars, type IconTeam } from "@/features/icons/team-look";

/**
 * A box of files reaches halfway into the gaps and out to the panel's edges, unseen: a file let go beside
 * a folder's rows, or a right click there, is still that folder's and never another one's.
 */
const REACH = "relative isolate before:absolute before:-inset-x-2 before:-inset-y-0.5 before:-z-1";

/** `TeamBox` answers its only row's open menu. A row of a tree has a mark of its own for that, which it doesn't know. */
const MENU_OPEN = "has-[>[data-box-head][data-menu-open]:only-child]:bg-(--row-hover)";

/**
 * The box around one team folder's rows in a tree, in the folder's own faint color. The rows take their
 * colors from it and stay rows of the tree. While the folder is closed its row is alone in the box, so
 * the whole box answers the pointer and the keyboard (`data-box-head` on that row), and takes the color
 * of the selected row. `rootId` is the folder's, where the rows are its files: what happens on the box but
 * on none of its rows is the folder's own.
 */
export function TeamRowsBox({
  rootId,
  team,
  selected = false,
  ...props
}: {
  rootId?: string;
  team: IconTeam | null | undefined;
  /** The folder is closed and selected. */
  selected?: boolean;
  children: ReactNode;
  onDragOver?: (event: DragEvent) => void;
  onDrop?: (event: DragEvent) => void;
}) {
  return (
    <TeamBox
      role="none"
      data-root-id={rootId}
      vars={teamVars(teamLook(team))}
      selected={selected}
      className={cn("[--row-rest:var(--team-box)]", rootId && REACH, !selected && MENU_OPEN)}
      {...props}
    />
  );
}
