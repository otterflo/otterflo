import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@otterflo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, FolderManagementIcon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { at } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { NodeIcon } from "@/features/files/node-icon";
import { projectsQuery } from "@/features/tasks/queries";
import { tasksUi } from "@/features/tasks/tasks-ui";
import { BoxChevron, boxTrigger, useMenuPlace } from "./box-trigger";
import { focusOptions, noSuchRoute, type ChatFocus, type FocusOptions } from "./focus-api";

/*
 * The folder a chat works in, in the message box (contracts/product-api.md, "A chat's focus"): a team
 * folder, a project, or all folders. It is always there, also before the first chat. A team folder
 * shows its icon, a project the project folder's, as the drive draws them; where the box is narrow
 * the icon stands alone and the name is in its tooltip. The menu searches; then all folders, the team
 * folders the person is in, and the projects they can open (by team when there are several); then
 * "New project" (the usual dialog) and "Manage projects" (the projects page). ./focus-api.ts has the
 * calls.
 */

/** What the box says without a folder. */
export const ALL_FOLDERS = "All folders";

export interface FocusChoice {
  /** The chat's folder; null for all folders. */
  value: ChatFocus | null;
  onChange: (focus: ChatFocus | null) => void;
  /** Only the person who made the chat changes its folder; everyone else sees it. */
  canChange: boolean;
}

export interface FocusGroup {
  key: string;
  heading: string;
  options: ChatFocus[];
}

/** The menu's groups for what's typed (name or path): the team folders, then the projects, by team when there are several. */
export function focusGroups(options: FocusOptions, teams: readonly Pick<Team, "id" | "name">[], query = ""): FocusGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (option: ChatFocus) => words.every((word) => `${option.name} ${option.path}`.toLowerCase().includes(word));
  const groups: FocusGroup[] = [];
  const shownTeams = options.teams.filter(matches);
  if (shownTeams.length) groups.push({ key: "teams", heading: "Team Folders", options: shownTeams });
  const shownProjects = options.projects.filter(matches);
  const teamIds = [...new Set(shownProjects.map((option) => option.teamId ?? ""))];
  if (teamIds.length <= 1) {
    if (shownProjects.length) groups.push({ key: "projects", heading: "Projects", options: shownProjects });
    return groups;
  }
  const order = (teamId: string) => {
    const at = teams.findIndex((team) => team.id === teamId);
    return at === -1 ? teams.length : at;
  };
  for (const teamId of teamIds.sort((a, b) => order(a) - order(b))) {
    const name = teams.find((team) => team.id === teamId)?.name;
    groups.push({ key: `projects:${teamId}`, heading: name ? `${name} projects` : "Other projects", options: shownProjects.filter((option) => (option.teamId ?? "") === teamId) });
  }
  return groups;
}

/** The menu's options and whether the server lists them (one without the projects list has no folder for a chat). */
export function useFocusOptions(workspaceId: string, enabled: boolean) {
  const teams = useQuery({ ...teamsQuery(workspaceId), enabled, staleTime: 60_000 });
  const projects = useQuery({ ...projectsQuery(workspaceId), enabled, staleTime: 60_000, retry: false });
  const options = useMemo(() => focusOptions(teams.data, projects.data), [teams.data, projects.data]);
  return {
    options,
    teams: teams.data ?? [],
    loading: teams.isPending || projects.isPending,
    missing: projects.isError && noSuchRoute(projects.error),
  };
}

/** A folder's mark, 16 px: all folders, a team folder's own icon, or the project folder's. */
function FocusMark({ focus, teams }: { focus: ChatFocus | null; teams: readonly Team[] }) {
  if (!focus) return <ColorIcon name="folder" size={16} className="shrink-0" />;
  if (focus.kind === "team") {
    return <TeamFolderSquare team={teams.find((each) => each.id === focus.teamId) ?? null} size={16} className="shrink-0" />;
  }
  return <NodeIcon name={focus.name} role="projectFolder" className="size-4 shrink-0" />;
}

const check = (on: boolean): ReactNode =>
  on ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Picked" className="size-3.5 text-foreground" /> : undefined;

/**
 * The menu's folders: all of them, then the groups. The mark starts on the chat's own, and every row
 * above it waits for ↑: ↵ straight after opening changes nothing.
 */
export function FolderRows({
  groups,
  teams,
  current,
  query,
  loading,
  onPick,
}: {
  groups: readonly FocusGroup[];
  teams: readonly Team[];
  current: ChatFocus | null;
  query: string;
  loading: boolean;
  onPick: (focus: ChatFocus | null) => void;
}) {
  const typed = query.trim();
  const before = useMemo(() => {
    if (typed || !current) return new Set<string>();
    const values = ["all", ...groups.flatMap((group) => group.options.map((option) => `${option.kind}:${option.id}`))];
    const at = values.indexOf(`${current.kind}:${current.id}`);
    return new Set(at > 0 ? values.slice(0, at) : []);
  }, [groups, current, typed]);
  const showsAll = !typed || ALL_FOLDERS.toLowerCase().includes(typed.toLowerCase());
  return (
    <>
      {showsAll ? (
        <CommandItem
          value="all"
          passive={before.has("all")}
          icon={<FocusMark focus={null} teams={teams} />}
          aria-current={current === null || undefined}
          meta={check(current === null)}
          onSelect={() => onPick(null)}
        >
          <span>{ALL_FOLDERS}</span>
        </CommandItem>
      ) : null}
      {groups.length === 0 && !showsAll ? <CommandEmpty className="py-4">{loading ? "Loading" : `Nothing matches “${typed}”`}</CommandEmpty> : null}
      {groups.map((group) => (
        <CommandGroup key={group.key} heading={group.heading}>
          {group.options.map((option) => {
            const value = `${option.kind}:${option.id}`;
            const selected = option.id === current?.id;
            return (
              <CommandItem
                key={value}
                value={value}
                passive={before.has(value)}
                icon={<FocusMark focus={option} teams={teams} />}
                title={option.path}
                aria-current={selected || undefined}
                meta={check(selected)}
                onSelect={() => onPick(option)}
              >
                <span>{option.name}</span>
              </CommandItem>
            );
          })}
        </CommandGroup>
      ))}
    </>
  );
}

export function FocusChip({
  workspaceId,
  choice,
  returnFocus,
}: {
  workspaceId: string;
  choice: FocusChoice;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const menu = useMenuPlace(open, 448);
  const { options, teams, loading } = useFocusOptions(workspaceId, true);
  const groups = useMemo(() => focusGroups(options, teams, query), [options, teams, query]);
  const current = choice.value;
  const pick = (focus: ChatFocus | null) => {
    setOpen(false);
    if ((focus?.id ?? null) !== (current?.id ?? null)) choice.onChange(focus);
  };
  const works = current ? `Works in ${current.name}` : "Works in all folders";

  const inside = (
    <>
      {/* 20 px where it stands alone, 16 beside its name. */}
      <span className="flex size-5 shrink-0 items-center justify-center *:scale-125 @min-[600px]/composer:size-4 @min-[600px]/composer:*:scale-100">
        <FocusMark focus={current} teams={teams} />
      </span>
      <span className="max-w-[200px] truncate group-data-[hide~=folder]/box-row:hidden">{current?.name ?? ALL_FOLDERS}</span>
    </>
  );
  const className = cn(boxTrigger, "gap-1.5 px-1 @min-[600px]/composer:px-2");

  // Someone else's chat: its folder shows, and the tooltip says who changes it.
  if (!choice.canChange) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={<button type="button" aria-disabled="true" aria-label={`${works}. Only the person who started the chat changes it`} className={cn(className, "hover:bg-transparent hover:text-muted-foreground")} />}
        >
          {inside}
        </TooltipTrigger>
        <TooltipContent>{works}. Only the person who started the chat changes it</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setQuery("");
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger ref={menu.trigger} aria-label={works} className={className} />}>
          {inside}
          <BoxChevron className="group-data-[hide~=folder]/box-row:hidden" />
        </TooltipTrigger>
        <TooltipContent>{works}</TooltipContent>
      </Tooltip>
      <PopoverContent side={menu.side} align="start" initialFocus={input} finalFocus={returnFocus} style={menu.style} className="w-80 overflow-hidden p-0">
        <Command resetKey={query}>
          <CommandInput ref={input} aria-label="Search team folders and projects" placeholder="Search team folders and projects" value={query} onChange={(event) => setQuery(event.target.value)} />
          <CommandList aria-label="Works in">
            {/* The folders and projects scroll on their own, so New project and Manage projects stay in view. */}
            <div className="max-h-72 overflow-y-auto">
              <FolderRows groups={groups} teams={teams} current={current} query={query} loading={loading} onPick={pick} />
            </div>
            <CommandSeparator />
            <CommandItem
              value="new-project"
              icon={<HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />}
              onSelect={() => {
                setOpen(false);
                tasksUi.openCreateProject(current?.teamId ? { teamId: current.teamId } : {});
              }}
            >
              New project
            </CommandItem>
            <CommandItem
              value="manage-projects"
              icon={<HugeiconsIcon icon={FolderManagementIcon} strokeWidth={1.5} />}
              onSelect={() => {
                setOpen(false);
                void navigate(at.allProjects());
              }}
            >
              Manage projects
            </CommandItem>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
