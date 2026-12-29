import { useQuery } from "@tanstack/react-query";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { CancelCircleIcon, HugeiconsIcon, PencilEdit02Icon, UserIcon, UserMultipleIcon } from "@otterflo/ui/lib/icons";
import { Nobody, PersonMenu } from "@/features/people/person-menu";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { inReview, isSubagentTask, reviewerOf, workerOf } from "./task-display";
import { NO_PROJECT } from "./task-paths";
import type { Project, TaskSummary } from "./types";
import { ProjectIcon, ProjectsIcon } from "./work-icons";

type Person = `user:${string}`;

/** Who has a task, who made it and which project: what a page of tasks shows. `any` shows everything. */
export interface TaskFilter {
  /** Everyone, me, agents, no one, or one person by user id: "user:u-1". */
  assignee: "any" | "me" | "agents" | "none" | Person;
  /** Who made the task: the person, or an agent for anyone. */
  createdBy: "any" | "me" | "agents";
  project: string;
}

export const NO_FILTER: TaskFilter = { assignee: "any", createdBy: "any", project: "any" };

export function filterCount(filter: TaskFilter): number {
  return Number(filter.assignee !== "any") + Number(filter.createdBy !== "any") + Number(filter.project !== "any");
}

const personIn = (filter: TaskFilter): string | null => (filter.assignee.startsWith("user:") ? filter.assignee.slice("user:".length) : null);

/** Whether a task is with someone: it is theirs, an agent is doing it for them, or they look at it before it is done. */
export function isWith(task: TaskSummary, userId: string): boolean {
  if (task.assignee?.type === "user" && task.assignee.id === userId) return true;
  if (task.running && task.startedBy?.id === userId && !isSubagentTask(task)) return true;
  return inReview(task) && reviewerOf(task)?.id === userId;
}

/** The tasks a filter keeps. `me` is the person's user id. "Agents" and "No one" go by whom the card names. */
export function applyFilter<T extends TaskSummary>(tasks: readonly T[], filter: TaskFilter, me: string): T[] {
  const person = filter.assignee === "me" ? me : personIn(filter);
  return tasks.filter((task) => {
    if (person && !isWith(task, person)) return false;
    if (filter.assignee === "agents" && workerOf(task)?.type !== "agent") return false;
    if (filter.assignee === "none" && workerOf(task)) return false;
    // "Me": tasks I made myself, not ones an agent made for me.
    if (filter.createdBy === "me" && !(task.createdBy?.userId === me && !task.createdBy.agent)) return false;
    if (filter.createdBy === "agents" && !task.createdBy?.agent) return false;
    if (filter.project === NO_PROJECT && task.projectId) return false;
    if (filter.project !== "any" && filter.project !== NO_PROJECT && task.projectId !== filter.project) return false;
    return true;
  });
}

const CHOICES: readonly { value: Exclude<TaskFilter["assignee"], Person>; label: string; icon: PartIcon }[] = [
  { value: "any", label: "Everyone", icon: UserMultipleIcon },
  { value: "me", label: "Me", icon: UserIcon },
  { value: "agents", label: "Agents", icon: <Face agent={{ name: "Agents" }} size={20} aria-hidden /> },
  { value: "none", label: "No one", icon: <Nobody /> },
];

/** "Everyone" beside a page's title: whose tasks it shows. */
export function WhoFilter({ filter, onChange }: { filter: TaskFilter; onChange: (filter: TaskFilter) => void }) {
  const { me, workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id));
  const personId = personIn(filter);
  const name = personId
    ? (members.data?.find(({ userId }) => userId === personId)?.name ?? "Former member")
    : CHOICES.find(({ value }) => value === filter.assignee)!.label;
  return (
    <PersonMenu
      value={personId ? { type: "user", id: personId } : (filter.assignee as Exclude<TaskFilter["assignee"], Person>)}
      onPick={(who) => onChange({ ...filter, assignee: who === null ? "none" : typeof who === "string" ? who : `user:${who.id}` })}
      first={CHOICES}
      noOne={false}
      exclude={me.user.id}
      align="end"
      trigger={
        <ChoiceButton icon={filter.assignee === "any" ? UserMultipleIcon : UserIcon} aria-label={`Whose tasks: ${name}`}>
          {name}
        </ChoiceButton>
      }
    />
  );
}

/** The rest of the filter, for the page's ··· menu: who made a task, and its project. `who` is for a page that has no "Everyone" beside its title. */
export function MoreFilters({ filter, onChange, projects, who = false }: { filter: TaskFilter; onChange: (filter: TaskFilter) => void; projects: readonly Project[]; who?: boolean }) {
  return (
    <>
      {who ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <HugeiconsIcon icon={UserIcon} strokeWidth={1.5} />
            Assigned to
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={filter.assignee} onValueChange={(value) => onChange({ ...filter, assignee: value as TaskFilter["assignee"] })}>
              {CHOICES.map(({ value, label }) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  {value === "any" ? "Anyone" : label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} />
          Created by
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuRadioGroup value={filter.createdBy} onValueChange={(value) => onChange({ ...filter, createdBy: value as TaskFilter["createdBy"] })}>
            <DropdownMenuRadioItem value="any">Anyone</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="me">Me</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="agents">Agents</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {projects.length > 0 ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ProjectsIcon />
            Project
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-[min(26rem,var(--available-height))] max-w-72">
            <DropdownMenuRadioGroup value={filter.project} onValueChange={(value) => onChange({ ...filter, project: String(value) })}>
              <DropdownMenuRadioItem value="any">Any project</DropdownMenuRadioItem>
              {projects.map((project) => (
                <DropdownMenuRadioItem key={project.id} value={project.id}>
                  <ProjectIcon project={project} />
                  <span className="truncate">{project.name}</span>
                </DropdownMenuRadioItem>
              ))}
              <DropdownMenuRadioItem value={NO_PROJECT}>No project</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      {filterCount(filter) > 0 ? (
        <DropdownMenuItem onClick={() => onChange(NO_FILTER)}>
          <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={1.5} />
          Clear filters
        </DropdownMenuItem>
      ) : null}
    </>
  );
}
