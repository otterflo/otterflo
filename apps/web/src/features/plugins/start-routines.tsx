import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { routinesApi, useStoreRoutine } from "@/features/routines/api";
import type { Team } from "@/lib/api/types";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { starterRoutine, type Starter } from "./starters";
import type { AccountTrigger } from "./types";

/*
 * Routines that start when something happens in a plugin: a new email, a comment on a pull request. An idea
 * is saved paused in the team folder picked here, and opens there to be looked over and started.
 */

export interface RoutineIdeas {
  ideas: readonly Starter[];
  /** The team folders whose routines can use it, and the picked one. */
  folders: readonly Team[];
  folder: Team | null;
  pickFolder: (teamId: string) => void;
  use: (idea: Starter) => void;
  /** The id of the one being saved. */
  using: string | null;
}

/** `teamIds`: the team folders whose agents can use it, or null for every one. */
export function useRoutineIdeas({ starters, teamIds, accountId }: { starters: readonly Starter[]; teamIds: readonly string[] | null; accountId?: string | null }): RoutineIdeas {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const store = useStoreRoutine(workspace.id);
  const { teams } = useTaskTeams();
  const [picked, setPicked] = useState<string | null>(null);
  const folders = teams.filter((team) => !teamIds || teamIds.includes(team.id));
  // A routine for everyone is rarer than one for a team.
  const folder = folders.find((team) => team.id === picked) ?? folders.find((team) => !team.isGeneral) ?? folders[0] ?? null;
  const save = useMutation({
    mutationFn: async ({ idea, teamId }: { idea: Starter; teamId: string }) => {
      const created = await routinesApi.create(workspace.id, starterRoutine(idea, { teamId, accountId }));
      return routinesApi.pause(created.id);
    },
    onSuccess: (routine) => {
      store(routine);
      toast.success(`Saved “${routine.name}”, paused`, { description: `In ${folder?.name ?? "the team folder"}. Look it over, then start it.` });
      void navigate(at.routine(routine));
    },
    onError: (error) => toast.error("Couldn’t save the routine", { description: failureText(error, "Try again in a moment.") }),
  });
  return {
    ideas: folder ? starters : [],
    folders,
    folder,
    pickFolder: setPicked,
    use: (idea) => folder && save.mutate({ idea, teamId: folder.id }),
    using: save.isPending ? save.variables.idea.id : null,
  };
}

/** What a routine can start on, and ideas for one. */
export function RoutineStarts({ events, ideas: { ideas, folders, folder, pickFolder, use, using } }: { events: readonly AccountTrigger[]; ideas: RoutineIdeas }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card className="bg-transparent">
        <ul aria-label="Starts routines on" className="flex flex-col">
          {events.map((event) => (
            <li key={event.event} className="flex min-h-11 flex-wrap items-center gap-x-3 border-b border-line-subtle px-4 py-2 last:border-b-0">
              <span className="min-w-0 flex-[1_1_auto] text-sm text-foreground">{event.label}</span>
              <span className="min-w-0 text-xs text-muted-foreground">{event.hint}</span>
            </li>
          ))}
        </ul>
      </Card>
      {ideas.length ? (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h3 className="text-sm text-muted-foreground">Ideas for a routine</h3>
            {folders.length > 1 && folder ? <FolderPicker folders={folders} folder={folder} onPick={pickFolder} /> : null}
          </div>
          <ul className="flex flex-col">
            {ideas.map((idea) => (
              <li key={idea.id} className="flex min-h-13 items-center gap-3 border-b border-line-subtle py-2 last:border-b-0">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm text-foreground">{idea.name}</span>
                  <span className="text-xs text-muted-foreground">{idea.when}</span>
                </span>
                <Button size="sm" variant="outline" aria-label={`Use “${idea.name}”`} disabled={using !== null} loading={using === idea.id} onClick={() => use(idea)}>
                  Use
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function FolderPicker({ folders, folder, onPick }: { folders: readonly Team[]; folder: Team; onPick: (teamId: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <ChoiceButton variant="ghost" icon={<TeamFolderSquare team={folder} size={14} />}>
            In {folder.name}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent align="end" className="max-h-[min(22rem,var(--available-height))] w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>The routine’s team folder</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={folder.id} onValueChange={onPick}>
            {folders.map((team) => (
              <DropdownMenuRadioItem key={team.id} value={team.id} closeOnClick>
                <TeamFolderSquare team={team} size={16} />
                <span className="min-w-0 flex-1 truncate">{team.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
