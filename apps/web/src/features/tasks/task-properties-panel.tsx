import { ItemIcon } from "@/features/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FOLDER_MARK_COLOR } from "@/features/files/file-icon";
import { ReviewerMenu, reviewerInput } from "@/features/design/review/reviewer";
import { StartedFromLine } from "@/features/swarms/task-lines";
import { OpenLink } from "@/shell/open-link";
import { AssigneeMenu, CreatedBy, DueMenu, LabelsMenu, PriorityMenu, StatusMenu } from "./task-properties";
import { ProjectIcon } from "./work-icons";
import type { Project, TaskSummary, UpdateTaskInput } from "./types";

/**
 * A property menu's trigger as a row of the Properties panel: full width, no line or fill until
 * it is hovered or open. Empty properties keep the pills' gray name ("Assignee", "Due date").
 */
export const PROPERTY_ROW =
  "h-8 w-full justify-start rounded-md border-transparent bg-transparent px-2 font-normal hover:bg-accent focus-visible:border-transparent focus-visible:bg-accent aria-expanded:bg-accent data-popup-open:bg-accent";

/**
 * A task's Properties panel, Linear-style: status, priority, assignee, the reviewer on design
 * requests, labels, due date and project, a row each, then where an agent's task was started from
 * and who created the task. It is the right column of the task page and of a task file in Files,
 * so the title, the description and the activity under it keep the main column to themselves.
 */
export function TaskPropertiesPanel({
  task,
  project,
  onChange,
  disabled,
  className,
}: {
  task: TaskSummary;
  project?: Project;
  onChange: (input: UpdateTaskInput) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <section aria-label="Properties" className={cn("flex shrink-0 flex-col px-2 pt-1 pb-2", className)}>
      <h2 className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">Properties</h2>
      <div className="flex flex-col">
        <StatusMenu status={task.status ?? "todo"} disabled={disabled} onPick={(status) => onChange({ status })} pillClassName={PROPERTY_ROW} />
        <PriorityMenu priority={task.priority ?? "none"} disabled={disabled} onPick={(priority) => onChange({ priority })} pillClassName={PROPERTY_ROW} />
        <AssigneeMenu task={task} disabled={disabled} onPick={(assignee) => onChange({ assignee })} pillClassName={PROPERTY_ROW} />
        {/* Design requests (W109): who approves. Hidden on other tasks. */}
        <ReviewerMenu task={task} disabled={disabled} onPick={(reviewer) => onChange(reviewerInput(reviewer))} pillClassName={PROPERTY_ROW} />
        <LabelsMenu task={task} disabled={disabled} onPick={(labels) => onChange({ labels })} pillClassName={PROPERTY_ROW} />
        <DueMenu task={task} disabled={disabled} onPick={(due) => onChange({ due })} pillClassName={PROPERTY_ROW} />
        {/* The project is the folder the task file is in: the row opens it where it opens (shell/open-item.ts): its page in Tasks, its folder in Files' tree. */}
        {project ? (
          <OpenLink
            item={{ kind: "project", project, folder: project.nodeId ? { id: project.nodeId, name: project.name } : null }}
            className="flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <ItemIcon nodeId={project.nodeId} icon={project.icon} size="xs" fallback={<ProjectIcon className={cn("size-3.5", FOLDER_MARK_COLOR)} strokeWidth={1.75} />} />
            <span className="truncate">{project.name}</span>
          </OpenLink>
        ) : null}
        {/* An agent's task: the lead that started it (features/swarms). */}
        <StartedFromLine task={task} className="px-2 pt-2 pb-1" />
        <CreatedBy task={task} stacked className="px-2 pt-2 pb-1" />
      </div>
    </section>
  );
}
