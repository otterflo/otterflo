import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { FilterHorizontalIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { Project, TaskSummary } from "./types";

/** Who, who made them and which project a board or list shows. `any` shows everything. */
export interface TaskFilter {
  assignee: "any" | "me" | "agents" | "none";
  /** Who made the task: the person, or an agent for anyone. */
  createdBy: "any" | "me" | "agents";
  project: string;
}

export const NO_FILTER: TaskFilter = { assignee: "any", createdBy: "any", project: "any" };

export function filterCount(filter: TaskFilter): number {
  return Number(filter.assignee !== "any") + Number(filter.createdBy !== "any") + Number(filter.project !== "any");
}

/** The tasks a filter keeps. `me` is the person's user id. */
export function applyFilter<T extends TaskSummary>(tasks: readonly T[], filter: TaskFilter, me: string): T[] {
  return tasks.filter((task) => {
    if (filter.assignee === "me" && !(task.assignee?.type === "user" && task.assignee.id === me)) return false;
    if (filter.assignee === "agents" && task.assignee?.type !== "agent" && !task.running) return false;
    if (filter.assignee === "none" && task.assignee) return false;
    // "Me": tasks I made myself, not ones an agent made for me.
    if (filter.createdBy === "me" && !(task.createdBy?.userId === me && !task.createdBy.agent)) return false;
    if (filter.createdBy === "agents" && !task.createdBy?.agent) return false;
    if (filter.project === "none" && task.projectId) return false;
    if (filter.project !== "any" && filter.project !== "none" && task.projectId !== filter.project) return false;
    return true;
  });
}

/** The Filter button in a board's header (W13): assignee, who made the task, and project. */
export function TaskFilterMenu({
  filter,
  onChange,
  projects,
}: {
  filter: TaskFilter;
  onChange: (filter: TaskFilter) => void;
  projects: readonly Project[];
}) {
  const count = filterCount(filter);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" title="Filter" aria-label={count ? `Filter, ${count} on` : "Filter"} />}>
        <HugeiconsIcon icon={FilterHorizontalIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
        <span className="@max-xl/task-bar:sr-only">Filter</span>
        {count ? <span className="rounded-sm bg-tint px-1 text-2xs font-medium text-tint-foreground">{count}</span> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Assignee</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={filter.assignee} onValueChange={(value) => onChange({ ...filter, assignee: value as TaskFilter["assignee"] })}>
            <DropdownMenuRadioItem value="any">Anyone</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="me">Me</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="agents">Agents</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="none">No one</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Created by</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={filter.createdBy} onValueChange={(value) => onChange({ ...filter, createdBy: value as TaskFilter["createdBy"] })}>
            <DropdownMenuRadioItem value="any">Anyone</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="me">Me</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="agents">Agents</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {projects.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Project</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={filter.project} onValueChange={(value) => onChange({ ...filter, project: String(value) })}>
                <DropdownMenuRadioItem value="any">Any project</DropdownMenuRadioItem>
                {projects.map((project) => (
                  <DropdownMenuRadioItem key={project.id} value={project.id}>
                    <span className="truncate">{project.name}</span>
                  </DropdownMenuRadioItem>
                ))}
                <DropdownMenuRadioItem value="none">No project</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </>
        ) : null}
        {count ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange(NO_FILTER)}>Clear filters</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
