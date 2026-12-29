import { Link, useNavigate } from "@tanstack/react-router";
import type { KeyboardEvent, ReactNode } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { PanelRow, RowButton } from "@otterflo/ui/components/panel-row";
import { TeamBox, TeamBoxHead } from "@otterflo/ui/components/team-box";
import { ArrowUpRight01Icon, FilterRemoveIcon, Folder01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { teamLook, teamVars } from "@/features/icons/team-look";
import type { Team } from "@/lib/api/types";
import { at } from "@/lib/links";
import { openWithArrows } from "./panel-keys";
import { PanelError, PanelNote, TeamBoxesLoading } from "./panel-state";
import { useOwnTeams, type TeamFilter } from "./team-filter";

/** For a Team Folders section's `useVisible`: it is left out once it is known that there are none, not while they load. */
export function useHasTeamFolders(): boolean {
  const teams = useOwnTeams().data;
  return !teams || teams.length > 0;
}

/**
 * The team folders of a section's side panel that the person can open, each in a box of its own color, in
 * the same order everywhere: the body of its Team Folders section.
 *
 * With `filter` a folder is a link, and the one that is on takes the stronger color. `useTeamFilter()`
 * gives it (./team-filter.ts), or a section with a page per team gives its own `chosen` and `link`. With
 * `open` a folder opens in place, by its chevron, or by a click anywhere on it when it is no link.
 */
export function TeamFolders({
  folders: some,
  filter,
  all,
  count,
  logos,
  menuItems,
  open,
  opens,
  onToggle,
  rows,
}: {
  /** The folders to show, in this order. Without it, every one the person can open. */
  folders?: readonly Team[];
  filter?: Pick<TeamFilter, "chosen" | "link">;
  /** The name of a row for everything, over the boxes: "All folders". */
  all?: string;
  /** How much of what the section holds is in a folder: 4, "6 open". Nothing shows for 0. */
  count?: (team: Team) => ReactNode;
  /** The tools connected to a folder, as 16px logos. */
  logos?: (team: Team) => ReactNode;
  /** More for a folder's menu, as `DropdownMenuItem`s, before "Open team page". */
  menuItems?: (team: Team) => ReactNode;
  /** The ids of the folders that are open. Leave it out when they don't open. */
  open?: ReadonlySet<string>;
  /** Whether there is something in a folder to open. One without has no chevron. */
  opens?: (team: Team) => boolean;
  onToggle?: (teamId: string, open: boolean) => void;
  /** What is in an open folder: `TeamBoxRow`s, `ChatRows boxed`, a `PanelNote boxed`. */
  rows?: (team: Team) => ReactNode;
}) {
  const teams = useOwnTeams();
  if (teams.isPending) {
    return (
      <div className="px-2">
        <TeamBoxesLoading />
      </div>
    );
  }
  if (!teams.data) return <PanelError what="the team folders" onRetry={() => void teams.refetch()} />;
  const folders = some ?? teams.data;
  if (folders.length === 0) return <PanelNote>No team folders yet</PanelNote>;
  return (
    <div className="flex flex-col gap-1 px-2">
      {all && filter ? (
        // Its icon and its name stand over those in the boxes.
        <PanelRow label={all} icon={Folder01Icon} selected={filter.chosen === null} render={<Link {...filter.link(null)} />} className="rounded-[9px] pl-7 [--row-gap:7px]" />
      ) : null}
      {folders.map((team) => {
        const folds = open && (opens?.(team) ?? true);
        const isOpen = folds ? open.has(team.id) : undefined;
        return (
          <TeamFolder
            key={team.id}
            team={team}
            filter={filter}
            count={count?.(team)}
            logos={logos?.(team)}
            menuItems={menuItems?.(team)}
            open={isOpen}
            onToggle={folds && onToggle ? () => onToggle(team.id, !isOpen) : undefined}
          >
            {isOpen ? rows?.(team) : null}
          </TeamFolder>
        );
      })}
    </div>
  );
}

function TeamFolder({
  team,
  filter,
  count,
  logos,
  menuItems,
  open,
  onToggle,
  children,
}: {
  team: Team;
  filter?: Pick<TeamFilter, "chosen" | "link">;
  count?: ReactNode;
  logos?: ReactNode;
  menuItems?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const chosen = filter?.chosen === team.id;
  // An open folder that is on says so on its own row, so what is in it stays readable.
  const whole = chosen && !open;
  const items = (
    <>
      {chosen ? (
        <DropdownMenuItem onClick={() => void navigate(filter.link(null))}>
          <HugeiconsIcon icon={FilterRemoveIcon} strokeWidth={1.5} />
          Show everything
        </DropdownMenuItem>
      ) : null}
      {menuItems}
      <DropdownMenuItem onClick={() => void navigate(at.teamspace(team))}>
        <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
        Open team page
      </DropdownMenuItem>
    </>
  );
  return (
    <TeamBox
      vars={teamVars(teamLook(team))}
      selected={whole}
      onKeyDown={onToggle ? (event: KeyboardEvent<HTMLElement>) => openWithArrows(event, Boolean(open), onToggle) : undefined}
    >
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <TeamBoxHead
              icon={<TeamFolderSquare team={team} size={16} />}
              name={team.name}
              count={count}
              logos={logos}
              selected={chosen}
              open={open}
              onToggle={onToggle}
              render={filter ? <Link {...filter.link(team.id)} /> : undefined}
              menu={
                <DropdownMenu>
                  <DropdownMenuTrigger render={<RowButton label={`More for ${team.name}`} />} />
                  <DropdownMenuContent align="start" side="right" className="w-44">
                    {items}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          }
        />
        <ContextMenuContent className="w-44">{items}</ContextMenuContent>
      </ContextMenu>
      {children}
    </TeamBox>
  );
}
