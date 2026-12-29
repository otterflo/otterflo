import { useQuery } from "@tanstack/react-query";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Switch } from "@otterflo/ui/components/switch";
import { HugeiconsIcon, FolderAddIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { teamsQuery } from "@/lib/api/queries";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { foldersLine, usageLine } from "./format";
import type { TeamLookupRow } from "./types";

export interface TeamFoldersProps {
  workspaceId: string;
  /** The category's name. */
  category: string;
  teams: readonly TeamLookupRow[];
  newTeamFoldersOn: boolean;
  categoryOff: boolean;
  canManage: boolean;
  onTeam: (teamId: string, on: boolean) => void;
  onNewFolders: (on: boolean) => void;
}

/**
 * Which team folders use a category, and the list that changes it: each folder with what it used this month and
 * its switch, then what a new team folder starts with (one setting for all of Built-in Lookups).
 */
export function TeamFoldersChoice(props: TeamFoldersProps) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <ChoiceButton size="lg" icon={UserMultipleIcon}>
            {foldersLine(props.teams)}
          </ChoiceButton>
        }
      />
      <PopoverContent align="end" className="w-[360px] max-w-(--available-width) p-0">
        <TeamFoldersList {...props} />
      </PopoverContent>
    </Popover>
  );
}

/** What opens: a row for each team folder. */
export function TeamFoldersList({ workspaceId, category, teams, newTeamFoldersOn, categoryOff, canManage, onTeam, onNewFolders }: TeamFoldersProps) {
  // A row names its team folder and nothing more: the icon comes from the workspace's own list.
  const folders = useQuery(teamsQuery(workspaceId)).data;
  const row = "flex min-h-10 items-center gap-2.5 px-3.5 text-sm";
  return (
    <>
      <div className="flex flex-col gap-0.5 px-3.5 pt-3 pb-2">
        <PopoverTitle>Team folders that use {category}</PopoverTitle>
        <PopoverDescription>{categoryOff ? "Off everywhere while the category is off." : "Agents at work in a folder look things up only where it is on."}</PopoverDescription>
      </div>
      <ul role="list" className="flex flex-col">
        {teams.map((team) => {
          const usage = usageLine(team.monthCalls, team.monthCents);
          return (
            <li key={team.teamId} className={row} onPointerEnter={showCutText}>
              <TeamFolderSquare team={folders?.find((each) => each.id === team.teamId)} size={16} />
              <span className="min-w-0 flex-1">
                <span {...CUT} className="block truncate">
                  {team.name}
                </span>
              </span>
              {usage ? <span className="shrink-0 text-[12px] leading-4 text-muted-foreground tabular-nums">{usage}</span> : null}
              <FolderSwitch label={`${category} in ${team.name}`} on={team.on} canManage={canManage} onChange={(on) => onTeam(team.teamId, on)} />
            </li>
          );
        })}
      </ul>
      <div className={`${row} mt-1 border-t border-border py-1.5 text-muted-foreground`}>
        <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">New team folders start with lookups on</span>
        <FolderSwitch label="New team folders start with lookups on" on={newTeamFoldersOn} canManage={canManage} onChange={onNewFolders} />
      </div>
    </>
  );
}

function FolderSwitch({ label, on, canManage, onChange }: { label: string; on: boolean; canManage: boolean; onChange: (on: boolean) => void }) {
  if (!canManage) return <span className="w-8 shrink-0 text-right text-muted-foreground">{on ? "On" : "Off"}</span>;
  return <Switch size="sm" aria-label={label} checked={on} onCheckedChange={(next) => onChange(next)} />;
}
