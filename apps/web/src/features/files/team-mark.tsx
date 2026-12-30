import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import type { IconTeam } from "@/features/icons/team-look";
import { TeamFolderSquare } from "./file-icon";

/**
 * A team folder's small icon at the end of a row that has no room for its name: the name shows under the
 * pointer, and a screen reader hears it.
 */
export function TeamMark({ team }: { team: IconTeam & { name: string } }) {
  return (
    <Tooltip>
      {/* Over the link that covers the row, and still in it, so a click opens the row. The room around the icon makes
          it easy to point at, and the empty `title` keeps the row's own tooltip away while the name shows. */}
      <TooltipTrigger title="" render={<span className="relative z-10 -m-1.5 flex p-1.5" />}>
        <TeamFolderSquare team={team} size={11} />
        <span className="sr-only">, {team.name}</span>
      </TooltipTrigger>
      {/* Beside the row: over it, it would cover the row's ··· button. */}
      <TooltipContent side="right">{team.name}</TooltipContent>
    </Tooltip>
  );
}
