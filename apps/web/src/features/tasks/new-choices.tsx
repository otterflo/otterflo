import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Calendar03Icon, UserIcon } from "@otterflo/ui/lib/icons";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { PersonMenu } from "@/features/people/person-menu";
import { membersQuery } from "@/lib/api/queries";
import { useTaskTeams, type TaskTeam } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { readStored, writeStored } from "@/lib/local-storage";
import { dueDay } from "@/lib/time";
import { DateMenu } from "./date-menu";
import { lastTeamKey } from "./tasks-ui";

/* What the boxes for a new task and a new project choose: where it goes, who has it, and a day. */

/** The team folders a person can add something to. One they may only read isn't offered. */
function useWritableTeams(): readonly TaskTeam[] {
  const { teams } = useTaskTeams();
  const canWrite = useCanWrite();
  return useMemo(() => teams.filter((team) => canWrite(team.rootId)), [teams, canWrite]);
}

const isString = (value: unknown): value is string => typeof value === "string";

/** Where something new goes: the team folder asked for, else the last one used, else the first. */
export function useTeamForNew(asked: string | null | undefined): { teams: readonly TaskTeam[]; team: TaskTeam | undefined; remember: (teamId: string) => void } {
  const { workspace } = useActiveWorkspace();
  const teams = useWritableTeams();
  const key = lastTeamKey(workspace.id);
  const find = (id: string | null | undefined) => (id ? teams.find((team) => team.id === id) : undefined);
  return { teams, team: find(asked) ?? find(readStored(key, "", isString)) ?? teams[0], remember: (teamId) => writeStored(key, teamId) };
}

/** The team folder of something new, as a button with its menu. */
export function TeamChoice({ teams, team, onPick, className }: { teams: readonly TaskTeam[]; team: TaskTeam | undefined; onPick: (teamId: string) => void; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={teams.length === 0}
        render={
          <ChoiceButton icon={<TeamFolderSquare team={team} size={14} />} aria-label={`Team folder: ${team?.name ?? "none"}`} className={className}>
            {team?.name ?? "No team folder"}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent className="max-h-[min(22rem,var(--available-height))] w-60">
        <DropdownMenuRadioGroup value={team?.id ?? null} onValueChange={(id) => id !== team?.id && onPick(String(id))}>
          {teams.map((choice) => (
            <DropdownMenuRadioItem key={choice.id} value={choice.id} label={choice.name} closeOnClick onPointerEnter={showCutText}>
              <TeamFolderSquare team={choice} size={16} />
              <span {...CUT} className="min-w-0 truncate">
                {choice.name}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** In place of the fields, for someone who may only read everywhere. */
export const NowhereToAdd = ({ what }: { what: "tasks" | "projects" }) => (
  <p className="text-sm text-muted-foreground">You can read your team folders, but not add {what} to them. An owner or an admin can change that.</p>
);

/** Who something new is with, or who leads it: `says` puts the name into words. */
export function PersonChoice({ value, onPick, noOne, what, says = (name) => name }: { value: TaskAssignee | null; onPick: (who: TaskAssignee | null) => void; noOne: string; what: string; says?: (name: string) => string }) {
  const { me, workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const name = value ? (value.id === me.user.id ? "You" : value.name) : null;
  return (
    <PersonMenu
      value={value}
      onPick={(who: TaskAssignee | null) => onPick(who)}
      noOne={noOne}
      trigger={
        <ChoiceButton
          variant={value ? "default" : "ghost"}
          icon={value ? <Face name={value.name} picture={members.data?.find(({ userId }) => userId === value.id)?.image} size={20} aria-hidden /> : UserIcon}
          aria-label={`${what}: ${name ?? noOne}`}
        >
          {name ? says(name) : noOne}
        </ChoiceButton>
      }
    />
  );
}

/** The day something new is due, or a project should be done. `empty` is what it is called, and says so while there is none. */
export function DayChoice({ day, onPick, empty, says = (words) => words }: { day: string | null; onPick: (day: string | null) => void; empty: string; says?: (words: string) => string }) {
  const words = day ? dueDay(day, new Date()).text : null;
  return (
    <DateMenu
      value={day}
      onPick={onPick}
      label={empty}
      trigger={
        <ChoiceButton variant={words ? "default" : "ghost"} icon={Calendar03Icon} aria-label={words ? `${empty}: ${words}` : empty}>
          {words ? says(words) : empty}
        </ChoiceButton>
      }
    />
  );
}
