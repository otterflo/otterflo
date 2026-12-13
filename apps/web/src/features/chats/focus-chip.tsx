import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@otterflo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Add01Icon, ArrowDown01Icon, FolderManagementIcon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { NodeIcon } from "@/features/files/node-icon";
import { projectsQuery } from "@/features/tasks/queries";
import { tasksUi } from "@/features/tasks/tasks-ui";
import { focusOptions, noSuchRoute, type ChatFocus, type FocusOptions } from "./focus-api";
import { chipClass } from "./where-chip";

/*
 * The composer's Focus chip, above the message box (contracts/product-api.md, "A chat's focus"):
 * the teamspace or project a chat works within, or the whole workspace, in the ask box's words
 * ("All of Acme Studio"). A team folder shows its icon, a project the project folder's glyph, as
 * the drive draws them. The menu searches; then the whole workspace, the teamspaces the person is
 * in, and the projects they can open (by teamspace when there are several); then "New project"
 * (the usual dialog) and "Manage projects" (the projects page). ./focus-api.ts has the calls.
 */

export interface FocusChoice {
  /** The chat's focus; null for the whole workspace. */
  value: ChatFocus | null;
  onChange: (focus: ChatFocus | null) => void;
  /** Only the person who made the chat changes its focus; everyone else sees it. */
  canChange: boolean;
}

export interface FocusGroup {
  key: string;
  heading: string;
  options: ChatFocus[];
}

/** The menu's groups for what's typed (name or path): the teamspaces, then the projects, by teamspace when there are several. */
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

/** The picker's options and whether the server lists them (a server without the projects list hides the chip). */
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

/** A focus's mark: the team folder's icon, or the project folder's glyph. */
function FocusMark({ focus, teams }: { focus: ChatFocus; teams: readonly Team[] }) {
  if (focus.kind === "team") {
    return <TeamFolderSquare team={teams.find((each) => each.id === focus.teamId) ?? null} size={14} />;
  }
  return <NodeIcon name={focus.name} role="projectFolder" strokeWidth={1.75} className="size-3.5 shrink-0" />;
}

const check = (on: boolean): ReactNode =>
  on ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Picked" className="size-3.5 text-foreground" /> : undefined;

export function FocusChip({
  workspaceId,
  choice,
  disabled,
  returnFocus,
}: {
  workspaceId: string;
  choice: FocusChoice;
  disabled?: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { options, teams, loading, missing } = useFocusOptions(workspaceId, true);
  const groups = useMemo(() => focusGroups(options, teams, query), [options, teams, query]);
  const current = choice.value;
  const whole = `All of ${workspace.name}`;
  // Until the person moves, the highlight starts on the current focus: the rows above it wait for ↑.
  const before = useMemo(() => {
    if (query.trim() || !current) return new Set<string>();
    const values = ["whole", ...groups.flatMap((group) => group.options.map((option) => `${option.kind}:${option.id}`))];
    const at = values.indexOf(`${current.kind}:${current.id}`);
    return new Set(at > 0 ? values.slice(0, at) : []);
  }, [groups, current, query]);
  if (missing) return null;
  const pick = (focus: ChatFocus | null) => {
    setOpen(false);
    if ((focus?.id ?? null) !== (current?.id ?? null)) choice.onChange(focus);
  };
  const showsWhole = !query.trim() || whole.toLowerCase().includes(query.trim().toLowerCase());

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setQuery("");
        setOpen(next);
      }}
    >
      <PopoverTrigger disabled={disabled || !choice.canChange} aria-label={`Working in ${current?.name ?? whole}`} className={chipClass}>
        {current && <span className="hidden shrink-0 @min-[400px]/composer:inline">Working in</span>}
        {current ? <FocusMark focus={current} teams={teams} /> : <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} className="size-3.5" />}
        <span className="truncate">{current?.name ?? whole}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" initialFocus={input} finalFocus={returnFocus} className="w-80 overflow-hidden p-0">
        <Command resetKey={query} className="max-h-[min(28rem,var(--available-height))]">
          <CommandInput ref={input} aria-label="Search team folders and projects" placeholder="Search team folders and projects" value={query} onChange={(event) => setQuery(event.target.value)} />
          <CommandList aria-label="Focus">
            {/* The teamspaces and projects scroll on their own, so New project and Manage projects stay in view. */}
            <div className="max-h-72 overflow-y-auto">
              {showsWhole ? (
                <CommandItem
                  value="whole"
                  icon={<WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={16} />}
                  aria-current={current === null || undefined}
                  meta={check(current === null)}
                  onSelect={() => pick(null)}
                >
                  <span className={cn(current === null && "text-tint-foreground")}>{whole}</span>
                </CommandItem>
              ) : null}
              {groups.length === 0 && !showsWhole ? (
                <CommandEmpty className="py-4">{loading ? "Loading" : `Nothing matches “${query.trim()}”`}</CommandEmpty>
              ) : null}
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
                        onSelect={() => pick(option)}
                      >
                        <span className={cn(selected && "text-tint-foreground")}>{option.name}</span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))}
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
