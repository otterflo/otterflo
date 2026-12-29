import { useNavigate } from "@tanstack/react-router";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { HugeiconsIcon, Link01Icon, PauseIcon, PlayCircleIcon, PlayIcon, Settings02Icon, StarIcon, StarOffIcon } from "@otterflo/ui/lib/icons";
import { useFavoriteActions, useFavorites } from "@/features/side-panel/favorites";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { canResume } from "./display";
import type { Routine } from "./types";
import { copyRoutineLink, type RoutineActions } from "./use-routine-actions";

/** What a routine's row offers on ··· and on a right click. What a person may not do isn't there. */
export function RoutineMenuItems({ routine, actions }: { routine: Routine; actions: RoutineActions }) {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const paused = routine.state === "paused";
  const turns = paused ? canResume(routine) : routine.canManage;
  return (
    <>
      {routine.canEdit ? (
        <DropdownMenuItem onClick={() => actions.run(routine)}>
          <HugeiconsIcon icon={PlayIcon} strokeWidth={1.5} />
          {paused ? "Run once" : "Run now"}
        </DropdownMenuItem>
      ) : null}
      {turns ? (
        <DropdownMenuItem onClick={() => actions.setOn(routine, paused)}>
          <HugeiconsIcon icon={paused ? PlayCircleIcon : PauseIcon} strokeWidth={1.5} />
          {paused ? "Turn on" : "Pause"}
        </DropdownMenuItem>
      ) : null}
      {routine.canEdit || turns ? <DropdownMenuSeparator /> : null}
      <FavoriteMenuItem routine={routine} />
      <DropdownMenuItem onClick={() => copyRoutineLink(workspace.slug, routine)}>
        <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
        Copy link
      </DropdownMenuItem>
      {routine.canEdit ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void navigate(at.editRoutine(routine))}>
            <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.5} />
            All settings
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}

export function FavoriteMenuItem({ routine }: { routine: Pick<Routine, "id" | "name"> }) {
  const { workspace } = useActiveWorkspace();
  const ref = { kind: "routine" as const, id: routine.id };
  const starred = useFavorites(workspace.id).isFavorite(ref);
  const favorites = useFavoriteActions(workspace.id);
  return (
    <DropdownMenuItem onClick={() => favorites.toggle({ ...ref, name: routine.name }, starred)}>
      <HugeiconsIcon icon={starred ? StarOffIcon : StarIcon} strokeWidth={1.5} />
      {starred ? "Remove from Favorites" : "Add to Favorites"}
    </DropdownMenuItem>
  );
}
