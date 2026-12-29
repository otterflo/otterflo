import { useMemo, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Add01Icon, Cancel01Icon, HugeiconsIcon, LockIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { projectsQuery } from "@/features/tasks/queries";
import { pathLabel } from "./format";
import { teamWords, type UsedByWords } from "./sharing";
import type { UsedByEntry } from "./types";

/*
 * "Who can use it": the team folders of a workspace's account, whole or one folder in each. What can be
 * picked are the workspace's team folders and the project folders in them.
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

/** Every team folder (General first), then the project folders in them, by path. `teams` is null until they are known. */
export function useUsedByChoices(workspaceId: string): { choices: UsedByChoice[]; teamOf: (teamId: string) => Team | null; teams: Team[] | null } {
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
      teams: teams.data || teams.isError ? list : null,
    };
  }, [teams.data, teams.isError, projects.data]);
}

const peopleOf = ({ isGeneral, memberCount }: Pick<Team, "isGeneral" | "memberCount">) =>
  isGeneral ? "Everyone" : `${memberCount.toLocaleString("en-US")} ${memberCount === 1 ? "person" : "people"}`;

/** A folder's own name. The way to it starts the same for all of a team's, so a narrow row says this instead. */
const lastOf = (path: string) => path.split("/").filter(Boolean).at(-1) ?? path;

/** The rows of a menu that says who can use something: every team folder, then the folders in them, each with a check while it is on the list. */
export function UsedByItems({
  value,
  choices,
  onToggle,
  keepsOne = false,
  closeOnClick = false,
}: {
  value: readonly UsedByEntry[];
  choices: readonly UsedByChoice[];
  onToggle: (entry: UsedByEntry) => void;
  /** Somebody has to be able to use it, so the last one stays on. */
  keepsOne?: boolean;
  closeOnClick?: boolean;
}) {
  const row = (choice: UsedByChoice) => {
    const isOn = value.some((entry) => sameEntry(entry, choice));
    return (
      <DropdownMenuCheckboxItem
        key={key(choice)}
        checked={isOn}
        disabled={keepsOne && isOn && value.length === 1}
        onCheckedChange={() => onToggle({ teamId: choice.teamId, name: choice.name, folder: choice.folder })}
        closeOnClick={closeOnClick}
      >
        <TeamFolderSquare team={choice.team} size={16} />
        <span className="min-w-0 flex-1 truncate">{choice.folder ? lastOf(choice.folder) : choice.name}</span>
        {choice.team ? <span className="max-w-[55%] shrink-0 truncate pl-3 text-xs text-muted-foreground">{choice.folder ? choice.name : peopleOf(choice.team)}</span> : null}
      </DropdownMenuCheckboxItem>
    );
  };
  const folders = choices.filter((choice) => choice.folder !== null);
  if (choices.length === 0) return <p className="px-1.5 py-1.5 text-sm text-muted-foreground">No team folders yet</p>;
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Who can use it</DropdownMenuLabel>
        {choices.filter((choice) => choice.folder === null).map(row)}
      </DropdownMenuGroup>
      {folders.length ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Only one folder</DropdownMenuLabel>
            {folders.map(row)}
          </DropdownMenuGroup>
        </>
      ) : null}
    </>
  );
}

/** How tall and wide a menu with those rows gets. */
export const USED_BY_MENU = "max-h-[min(22rem,var(--available-height))] w-72 max-w-(--available-width)";

/** A menu to pick who can use something, closed again by each pick. */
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} className={USED_BY_MENU}>
        <UsedByItems value={value} choices={choices} onToggle={onToggle} closeOnClick />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The icon that goes with who can use something: people, one team folder's own, or a lock. */
export function whoIcon({ who, teamId }: Pick<UsedByWords, "who" | "teamId">, teamOf: (teamId: string) => Team | null): PartIcon {
  if (who === "own") return LockIcon;
  return who === "team" ? <TeamFolderSquare team={teamOf(teamId ?? "")} size={14} /> : UserMultipleIcon;
}

/** In a form: who can use what is being added, with the same menu as on its page. */
export function UsedByField({ value, onChange, workspaceId, id }: { value: readonly UsedByEntry[]; onChange: (next: UsedByEntry[]) => void; workspaceId: string; id?: string }) {
  const { choices, teamOf, teams } = useUsedByChoices(workspaceId);
  const words = teamWords(value, teams ?? []);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <ChoiceButton id={id} size="lg" icon={whoIcon(words, teamOf)} className="self-start">
            {value.length ? words.short : "Pick a team folder"}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent className={USED_BY_MENU}>
        <UsedByItems value={value} choices={choices} onToggle={(entry) => onChange(toggleEntry(value, entry))} keepsOne />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Everyone on the list, a row each, with × for who may change it, and a last row that adds one. */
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
    <Card aria-busy={busy || undefined} className="bg-transparent">
      <ul aria-label="Who can use it" className="flex flex-col">
        {value.map((entry) => {
          const name = entry.folder ? pathLabel(entry.folder) : entry.name;
          return (
            <li key={key(entry)} className="flex min-h-11 items-center gap-3 border-b border-line-subtle py-2 pr-2.5 pl-4 last:border-b-0">
              <TeamFolderSquare team={teamOf(entry.teamId)} size={20} />
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{name}</span>
              {!entry.folder && teamOf(entry.teamId) ? <span className="shrink-0 text-xs text-muted-foreground">{peopleOf(teamOf(entry.teamId)!)}</span> : null}
              {/* The last one stays: somebody has to be able to use it. */}
              {canManage && value.length > 1 ? <RowButton label={`Take ${name} off`} icon={Cancel01Icon} disabled={busy} onClick={() => onChange(toggleEntry(value, entry))} /> : null}
            </li>
          );
        })}
        {canManage ? (
          <li className="flex min-h-11 items-center px-2.5">
            <UsedByMenu
              value={value}
              choices={choices}
              onToggle={(entry) => onChange(toggleEntry(value, entry))}
              trigger={
                <Button variant="ghost" size="sm" disabled={busy} className="px-1.5 font-normal text-muted-foreground">
                  <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} data-icon="inline-start" aria-hidden />
                  Add a team folder or a folder
                </Button>
              }
            />
          </li>
        ) : null}
      </ul>
    </Card>
  );
}
