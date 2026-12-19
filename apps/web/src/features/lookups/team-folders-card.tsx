import { cn } from "@otterflo/ui/lib/utils";
import { usageLine } from "./format";
import { LookupSwitch, SectionHeading } from "./lookup-bits";
import type { TeamLookupRow } from "./types";

function FolderGlyph({ add = false }: { add?: boolean }) {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" className={cn("shrink-0", add ? "text-muted-foreground" : "text-foreground")}>
      <path d={add ? "M3 6h6l2 2h10v11H3zM12 11v5M9.5 13.5h5" : "M3 6h6l2 2h10v11H3z"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * P10's Team folders: each team folder with this month's lookups of the category and its switch,
 * then "New team folders start on" (the workspace's setting, on every category page).
 */
export function TeamFoldersCard({
  category,
  teams,
  newTeamFoldersOn,
  categoryOff,
  canManage,
  onTeam,
  onNewFolders,
}: {
  category: string;
  teams: TeamLookupRow[];
  newTeamFoldersOn: boolean;
  categoryOff: boolean;
  canManage: boolean;
  onTeam: (teamId: string, on: boolean) => void;
  onNewFolders: (on: boolean) => void;
}) {
  const allOn = teams.every((team) => team.on);
  return (
    <section className="flex flex-col gap-2.5" aria-labelledby="lookup-team-folders">
      <SectionHeading
        id="lookup-team-folders"
        title="Team folders"
        note={categoryOff ? "Off everywhere while the category is off" : allOn && newTeamFoldersOn ? "On for everyone by default" : "Each folder's agents use what's on here"}
      />
      <ul className="flex flex-col overflow-clip rounded-[10px] border border-border bg-card">
        {teams.map((team) => (
          <li key={team.teamId} className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-3.5">
            <FolderGlyph />
            <span className={cn("min-w-0 flex-1 truncate text-sm", categoryOff || !team.on ? "text-muted-foreground" : "text-foreground")}>{team.name}</span>
            <span className="w-[140px] shrink-0 text-[13px] leading-[18px] text-muted-foreground tabular-nums">{usageLine(team.monthCalls, team.monthCents)}</span>
            <span className="flex w-10 shrink-0 justify-end">
              <LookupSwitch label={`${category} in ${team.name}`} checked={team.on} canManage={canManage} onCheckedChange={(on) => onTeam(team.teamId, on)} />
            </span>
          </li>
        ))}
        <li className="flex h-10 shrink-0 items-center gap-3 bg-sidebar px-3.5">
          <FolderGlyph add />
          <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-muted-foreground">New team folders start on</span>
          <span className="flex w-10 shrink-0 justify-end">
            <LookupSwitch label="New team folders start on" checked={newTeamFoldersOn} canManage={canManage} onCheckedChange={onNewFolders} />
          </span>
        </li>
      </ul>
    </section>
  );
}
