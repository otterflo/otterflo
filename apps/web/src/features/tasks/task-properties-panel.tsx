import { Link } from "@tanstack/react-router";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { FOLDER_MARK_COLOR } from "@/features/files/file-icon";
import { ReviewerMenu, reviewerInput } from "@/features/design/review/reviewer";
import { at } from "@/lib/links";
import { isBoolean, useStoredState } from "@/lib/local-storage";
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
 * A task's Properties panel: status, priority, assignee, the reviewer on design requests, labels,
 * due date and project, a row each, then who created the task, so the title and description keep
 * the main column to themselves. On the task page it tops the right column, above Activity, and
 * its heading folds it away (remembered on this device); a task file in Files has it as its own
 * right column, always open.
 */
export function TaskPropertiesPanel({
  task,
  project,
  onChange,
  disabled,
  collapsible = true,
  className,
}: {
  task: TaskSummary;
  project?: Project;
  onChange: (input: UpdateTaskInput) => void;
  disabled?: boolean;
  collapsible?: boolean;
  className?: string;
}) {
  const [stored, setOpen] = useStoredState("otterflo.tasks.propertiesOpen", true, isBoolean);
  const open = !collapsible || stored;
  return (
    <section aria-label="Properties" className={cn("flex shrink-0 flex-col border-b border-border px-2 pt-1 pb-2", className)}>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-8 w-fit items-center gap-1 px-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
        >
          Properties
          <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
        </button>
      ) : (
        <h2 className="flex h-8 items-center px-2 text-xs font-medium text-muted-foreground">Properties</h2>
      )}
      {open ? (
        <div className="flex flex-col">
          <StatusMenu status={task.status ?? "todo"} disabled={disabled} onPick={(status) => onChange({ status })} pillClassName={PROPERTY_ROW} />
          <PriorityMenu priority={task.priority ?? "none"} disabled={disabled} onPick={(priority) => onChange({ priority })} pillClassName={PROPERTY_ROW} />
          <AssigneeMenu task={task} disabled={disabled} onPick={(assignee) => onChange({ assignee })} pillClassName={PROPERTY_ROW} />
          {/* Design requests (W109): who approves. Hidden on other tasks. */}
          <ReviewerMenu task={task} disabled={disabled} onPick={(reviewer) => onChange(reviewerInput(reviewer))} pillClassName={PROPERTY_ROW} />
          <LabelsMenu task={task} disabled={disabled} onPick={(labels) => onChange({ labels })} pillClassName={PROPERTY_ROW} />
          <DueMenu task={task} disabled={disabled} onPick={(due) => onChange({ due })} pillClassName={PROPERTY_ROW} />
          {/* The project is the folder the task file is in: the row opens it. */}
          {project ? (
            <Link
              {...at.project(project)}
              className={cn(
                "flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-foreground outline-none hover:bg-accent focus-visible:bg-accent",
              )}
            >
              <ProjectIcon className={cn("size-3.5", FOLDER_MARK_COLOR)} strokeWidth={1.75} />
              <span className="truncate">{project.name}</span>
            </Link>
          ) : null}
          <CreatedBy task={task} stacked className="px-2 pt-2 pb-1" />
        </div>
      ) : null}
    </section>
  );
}
