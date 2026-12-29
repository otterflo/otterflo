import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { teamLook, teamVars } from "@/features/icons/team-look";
import { teamFilePath } from "@/features/instructions/model";
import { memoryPartsQuery } from "@/features/memory/api";
import { partsFor } from "@/features/memory/model";
import { currentCount } from "@/features/memory/rows";
import type { TeamFilter } from "@/features/side-panel/team-filter";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { GuideSection, Nothing } from "./guide-section";
import { notesLabel } from "./model";

/** The team folders the person is in, each in a box of its own color. A box leads to that folder's own part of the Guide. */
export function TeamBoxes({ teams, filter }: { teams: readonly Team[] | null; filter: Pick<TeamFilter, "link"> }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const memory = useQuery({ ...memoryPartsQuery(workspace.id), retry: false }).data;
  return (
    <GuideSection title="Team Folders">
      {teams?.length === 0 ? <Nothing>You aren't in a team folder yet.</Nothing> : null}
      <div className="grid grid-cols-1 gap-1.5 pt-1 empty:hidden @min-[480px]/page:grid-cols-2">
        {teams
          ? teams.map((team) => {
              const { own, projects } = partsFor(memory?.parts, { scope: "team", teamId: team.id });
              const notes = notesLabel(nodeAtPath(tree, teamFilePath(team.name))?.kind === "file", currentCount(own, projects));
              return (
                <Link
                  key={team.id}
                  {...filter.link(team.id)}
                  style={teamVars(teamLook(team))}
                  className="flex h-11 min-w-0 items-center gap-[9px] rounded-xl bg-(--team-box) px-3.5 outline-none hover:bg-[color-mix(in_oklab,var(--team-box),var(--team-selected))] focus-visible:bg-[color-mix(in_oklab,var(--team-box),var(--team-selected))] active:bg-(--team-selected)"
                >
                  <TeamFolderSquare team={team} size={18} />
                  <span dir="auto" className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                    {team.name}
                  </span>
                  {notes ? <span className="shrink-0 text-xs text-muted-foreground">{notes}</span> : null}
                  <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                </Link>
              );
            })
          : [0, 1, 2, 3].map((key) => <Skeleton key={key} className="h-11 rounded-xl" />)}
      </div>
    </GuideSection>
  );
}
