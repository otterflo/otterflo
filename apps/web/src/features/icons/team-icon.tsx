import type { ReactElement } from "react";
import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { IconPicker } from "./icon-picker";
import { useSetTeamIcon } from "./queries";

/*
 * A teamspace's own icon (contracts/icons-and-design-links.md, "Teamspaces"): the same picker as
 * any item, kept on the team (`customIcon`). Anyone who can open the teamspace may change it.
 */

type TeamLike = Pick<Team, "id" | "name" | "color"> & Partial<Pick<Team, "icon" | "customIcon" | "isGeneral">>;

/** The icon picker for a teamspace, on `trigger`. */
export function TeamIconPicker({ team, trigger, align = "start" }: { team: TeamLike; trigger: ReactElement; align?: "start" | "center" | "end" }) {
  const set = useSetTeamIcon();
  return <IconPicker value={team.customIcon ?? null} align={align} onPick={(icon) => set.mutate({ teamId: team.id, icon })} trigger={trigger} />;
}

/**
 * A teamspace page's header square: large (48 px), "Change icon" beside it on hover of the header
 * (`PAGE_HEADER_GROUP` on the header). Clicking the square opens the picker too.
 */
export function TeamspaceHeaderIcon({ team, canEdit = true, className }: { team: TeamLike; canEdit?: boolean; className?: string }) {
  const square = <TeamFolderSquare team={team} size={48} />;
  if (!canEdit) return <span className={className}>{square}</span>;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <TeamIconPicker
        team={team}
        trigger={
          <button type="button" aria-label="Change icon" className="rounded-[10px] outline-none hover:opacity-90">
            {square}
          </button>
        }
      />
      <TeamIconPicker
        team={team}
        trigger={
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground opacity-0 transition-opacity group-hover/page-header:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
          >
            Change icon
          </Button>
        }
      />
    </div>
  );
}
