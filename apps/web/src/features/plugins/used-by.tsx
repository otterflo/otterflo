import { useMemo, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Add01Icon, Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { projectsQuery } from "@/features/tasks/queries";
import { folderLine, pathLabel } from "./format";
import type { UsedByEntry } from "./types";

/*
 * "Who can use it" (W121a, W121c, W122, W123): a workspace account's teams, whole or one folder
 * in each. The choices are the workspace's team folders and the project folders in them, as the
 * secrets' folder picker offers (features/secrets).
 */

export interface UsedByChoice extends UsedByEntry {
  team: Team | null;
}

const key = (entry: Pick<UsedByEntry, "teamId" | "folder">) => `${entry.teamId}:${entry.folder ?? ""}`;

export function sameEntry(a: Pick<UsedByEntry, "teamId" | "folder">, b: Pick<UsedByEntry, "teamId" | "folder">): boolean {
  return key(a) === key(b);
}

/** Adds an entry, or takes it out when it is there. */
export function toggleEntry(list: readonly UsedByEntry[], entry: UsedByEntry): UsedByEntry[] {
  return list.some((item) => sameEntry(item, entry)) ? list.filter((item) => !sameEntry(item, entry)) : [...list, entry];
}

/**
 * Where a plugin starts on (founder, 2026-12-21: "enabled for all team folders" by default): every
 * team folder, whole, that the person may pick: all of them for owners and admins, the ones they are
 * in (and General) for a member.
 */
export function everyTeamEntry(choices: readonly UsedByChoice[], manager: boolean): UsedByEntry[] {
  return choices
    .filter((choice) => choice.folder === null && choice.team && (manager || choice.team.isMember || choice.team.isGeneral))
    .map((choice) => ({ teamId: choice.teamId, name: choice.name, folder: null }));
}

/** Every team folder (General first), then the project folders in them, by path. */
export function useUsedByChoices(workspaceId: string): { choices: UsedByChoice[]; teamOf: (teamId: string) => Team | null } {
  const teams = useQuery(teamsQuery(workspaceId));
  const projects = useQuery(projectsQuery(workspaceId));
  return useMemo(() => {
    const list = [...(teams.data ?? [])].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
    const byId = new Map(list.map((team) => [team.id, team]));
    const folders = (projects.data ?? [])
      .filter((project) => project.teamId && project.path && byId.has(project.teamId))
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((project) => ({ teamId: project.teamId!, name: byId.get(project.teamId!)!.name, folder: project.path, team: byId.get(project.teamId!)! }));
    return {
      choices: [...list.map((team) => ({ teamId: team.id, name: team.name, folder: null, team })), ...folders],
      teamOf: (teamId: string) => byId.get(teamId) ?? null,
    };
  }, [teams.data, projects.data]);
}

/** The picker's menu: team folders, then folders, each checked while it is on the list. */
export function UsedByMenu({
  value,
  choices,
  onToggle,
  trigger,
  align = "start",
}: {
  value: readonly UsedByEntry[];
  choices: readonly UsedByChoice[];
  onToggle: (entry: UsedByEntry) => void;
  trigger: ReactElement;
  align?: "start" | "end";
}) {
  const teams = choices.filter((choice) => choice.folder === null);
  const folders = choices.filter((choice) => choice.folder !== null);
  const row = (choice: UsedByChoice) => (
    <DropdownMenuCheckboxItem
      key={key(choice)}
      checked={value.some((entry) => sameEntry(entry, choice))}
      onCheckedChange={() => onToggle({ teamId: choice.teamId, name: choice.name, folder: choice.folder })}
      closeOnClick
    >
      <TeamFolderSquare team={choice.team} size={16} />
      <span className="min-w-0 flex-1 truncate">{choice.folder ? pathLabel(choice.folder) : choice.name}</span>
      {choice.folder === null ? <span className="shrink-0 text-xs text-muted-foreground">Every folder</span> : null}
    </DropdownMenuCheckboxItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} className="max-h-80 w-72">
        {choices.length === 0 ? <div className="px-2 py-1.5 text-xs text-muted-foreground">No team folders yet</div> : null}
        {teams.length ? (
          <DropdownMenuGroup>
            <DropdownMenuLabel>Team Folders</DropdownMenuLabel>
            {teams.map(row)}
          </DropdownMenuGroup>
        ) : null}
        {folders.length ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Folders</DropdownMenuLabel>
              {folders.map(row)}
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A team chip: its square, its name (or folder), and × when it can be taken out. */
export function TeamChip({
  entry,
  team,
  onRemove,
  className,
}: {
  entry: UsedByEntry;
  team: Team | null;
  onRemove?: () => void;
  className?: string;
}) {
  return (
    <span className={cn("flex h-6 items-center gap-1.5 rounded-[5px] pr-1.5 pl-1", className)}>
      <TeamFolderSquare team={team} size={16} />
      <span className="text-xs font-medium text-foreground">{entry.folder ? pathLabel(entry.folder) : entry.name}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Take out ${entry.folder ? pathLabel(entry.folder) : entry.name}`}
          onClick={onRemove}
          className="flex size-3.5 items-center justify-center rounded-[3px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2.4} className="size-2.5" />
        </button>
      ) : null}
    </span>
  );
}

/** W121a's field: the chips, then "Add a team or folder". */
export function UsedByField({
  value,
  onChange,
  workspaceId,
  invalid = false,
  id,
}: {
  value: readonly UsedByEntry[];
  onChange: (next: UsedByEntry[]) => void;
  workspaceId: string;
  invalid?: boolean;
  id?: string;
}) {
  const { choices, teamOf } = useUsedByChoices(workspaceId);
  return (
    <div
      id={id}
      aria-invalid={invalid || undefined}
      className="flex min-h-8.5 flex-wrap items-center gap-1.5 rounded-sm border border-input bg-field px-1.5 py-1 aria-invalid:border-destructive"
    >
      {value.map((entry) => (
        <TeamChip key={key(entry)} entry={entry} team={teamOf(entry.teamId)} className="bg-muted" onRemove={() => onChange(toggleEntry(value, entry))} />
      ))}
      <UsedByMenu
        value={value}
        choices={choices}
        onToggle={(entry) => onChange(toggleEntry(value, entry))}
        trigger={
          <button type="button" className="h-6 rounded-sm pl-1 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
            Add a team or folder
          </button>
        }
      />
    </div>
  );
}

/** W122's list: one 48 row per entry with ×, then "Add a team or folder". */
export function UsedByList({
  value,
  onChange,
  workspaceId,
  canManage,
  busy = false,
}: {
  value: readonly UsedByEntry[];
  onChange: (next: UsedByEntry[]) => void;
  workspaceId: string;
  canManage: boolean;
  busy?: boolean;
}) {
  const { choices, teamOf } = useUsedByChoices(workspaceId);
  return (
    <ul aria-label="Who can use it" aria-busy={busy || undefined} className="flex flex-col rounded-lg border border-border">
      {value.map((entry) => (
        <li key={key(entry)} className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-3 last:border-b-0">
          <TeamFolderSquare team={teamOf(entry.teamId)} size={16} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-foreground">{entry.name}</span>
            <span className="truncate text-xs text-muted-foreground">{folderLine(entry)}</span>
          </span>
          {canManage ? (
            <button
              type="button"
              aria-label={`Take ${entry.name} off`}
              disabled={busy}
              onClick={() => onChange(toggleEntry(value, entry))}
              className="flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent disabled:opacity-50"
            >
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" />
            </button>
          ) : null}
        </li>
      ))}
      {canManage ? (
        <li className="flex h-11 shrink-0 items-center px-3">
          <UsedByMenu
            value={value}
            choices={choices}
            onToggle={(entry) => onChange(toggleEntry(value, entry))}
            trigger={
              <button type="button" disabled={busy} className="flex items-center gap-2 text-sm font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-50">
                <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
                Add a team or folder
              </button>
            }
          />
        </li>
      ) : null}
    </ul>
  );
}
