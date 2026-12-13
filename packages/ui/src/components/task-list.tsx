"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { Alert02Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"

import { Badge } from "@otterflo/ui/components/badge"
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea"
import { TaskAddButton } from "@otterflo/ui/components/task-board"
import { TaskAssigneeMark } from "@otterflo/ui/components/task-card"
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons"
import { TeamSquare } from "@otterflo/ui/components/team-square"
import { taskStatusLabels, type TaskAssignee, type TaskPriority, type TaskStatus } from "@otterflo/ui/lib/tasks"

/** Rows respond to the width of the list, including when chat shares the window. */
function TaskList({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="list"
      data-slot="task-list"
      className={cn("@container/tasks flex min-w-0 flex-col p-4", className)}
      {...props}
    />
  )
}

/** Keep disclosure and quick create independent, including for keyboard users. */
function TaskListGroupHeader({
  status,
  title,
  count,
  onAdd,
  expanded,
  onToggle,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "title" | "onToggle"> & {
  status: TaskStatus
  title?: React.ReactNode
  count?: number
  onAdd?: () => void
  expanded?: boolean
  onToggle?: () => void
}) {
  const name = title ?? taskStatusLabels[status]
  const heading = (
    <>
      {onToggle ? (
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          strokeWidth={1.75}
          aria-hidden
          className={cn("size-3.5 motion-safe:transition-transform", expanded && "rotate-90")}
        />
      ) : (
        <TaskStatusIcon status={status} />
      )}
      <span className="truncate text-sm font-medium text-foreground">{name}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
    </>
  )
  return (
    <div
      data-slot="task-list-group-header"
      className={cn("flex h-9 shrink-0 items-center rounded-md bg-sidebar pr-2 not-first:mt-5", className)}
      {...props}
    >
      {onToggle ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-3 outline-none hover:bg-accent focus-visible:bg-accent"
        >
          {heading}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2 px-3">{heading}</span>
      )}
      {onAdd ? (
        <TaskAddButton
          label={`New task in ${typeof name === "string" ? name : taskStatusLabels[status]}`}
          onClick={onAdd}
        />
      ) : null}
    </div>
  )
}

/** The project lane of a row: its team's square and name. */
interface TaskListRowProject {
  name: string
  teamColor: string
  teamIcon?: IconSvgElement
  /** Replaces the team square, such as a folder icon on a team's own list (W14). */
  icon?: React.ReactNode
}

/** An agent working on the task, for the chip after the title with the halftone sea. */
interface TaskListRowRun {
  agentName: string
  startedFor: string
  /** Replaces "<agent> for <person>", such as "Waiting for you · test email" (W20). */
  label?: string
  /** Waiting for a person: the chip keeps its sea, and its words turn amber. */
  waiting?: boolean
}

type TaskListRowProps = useRender.ComponentProps<"div"> & {
  title: string
  taskId: string
  status: TaskStatus
  /** The task's own icon, after the status (the status stays first): contracts/icons-and-design-links.md. */
  icon?: React.ReactNode
  priority?: TaskPriority
  /** Already formatted, such as `Dec 4`. */
  due?: string | null
  /** Overdue dates turn yellow with a warning triangle. */
  overdue?: boolean
  labels?: readonly string[]
  project?: TaskListRowProject | null
  assignee?: TaskAssignee | null
  avatarUrl?: string
  /** An agent working on it: a blue chip after the title, with the halftone sea. */
  running?: TaskListRowRun | null
  /** Waiting for review: a blue chip after the title, such as "Alex to review · 3 files". */
  review?: { label: string } | null
  selected?: boolean
}

/** Rows that need repair use the same columns even when status or ID is unavailable. */
function TaskListLanes({
  status,
  taskId,
  children,
  place,
  priority,
  due,
  assignee,
  avatarUrl,
}: Pick<TaskListRowProps, "taskId" | "priority" | "assignee" | "avatarUrl"> & {
  status: React.ReactNode
  children: React.ReactNode
  place?: React.ReactNode
  due?: React.ReactNode
}) {
  return (
    <span
      className={cn(
        "grid min-h-12 w-full grid-cols-[28px_64px_minmax(0,1fr)_132px_28px_104px_28px] items-center gap-x-2 gap-y-1 px-2 py-2 text-xs text-muted-foreground",
        "@max-2xl/tasks:grid-cols-[28px_64px_minmax(0,1fr)_28px_104px_28px]",
        "@max-sm/tasks:grid-cols-[20px_minmax(0,1fr)_20px_92px_24px] @max-sm/tasks:gap-x-1.5 @max-sm/tasks:px-1"
      )}
    >
      <span className="flex justify-center @max-2xl/tasks:col-start-1 @max-2xl/tasks:row-span-2 @max-2xl/tasks:row-start-1">
        {status}
      </span>
      <span className="truncate tabular-nums @max-2xl/tasks:col-start-2 @max-2xl/tasks:row-start-2" title={taskId}>
        {taskId}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @max-2xl/tasks:col-start-2 @max-2xl/tasks:-col-end-1 @max-2xl/tasks:row-start-1">
        {children}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 @max-sm/tasks:col-start-2 @max-sm/tasks:-col-end-1 @max-sm/tasks:row-start-3 @max-sm/tasks:empty:hidden">
        {place}
      </span>
      <span className="flex justify-center">
        {priority && priority !== "none" ? <TaskPriorityIcon priority={priority} label /> : null}
      </span>
      <span className="flex min-w-0 items-center justify-end gap-1 text-right tabular-nums">{due}</span>
      <span className="flex justify-center">
        {assignee ? (
          <TaskAssigneeMark assignee={assignee} avatarUrl={avatarUrl} className="size-6" />
        ) : (
          <span role="img" aria-label="No assignee" className="size-5 rounded-full border border-dashed border-border-focus" />
        )}
      </span>
    </span>
  )
}

const taskRowClassName =
  "group/task-row block min-w-0 shrink-0 border-b border-border text-left outline-none last:border-b-0 hover:bg-sidebar focus-visible:bg-accent motion-safe:transition-colors data-selected:bg-tint data-selected:focus-visible:bg-tint-hover"

function TaskListRow({
  className,
  title,
  taskId,
  status,
  icon,
  priority,
  due,
  overdue = false,
  labels = [],
  project,
  assignee,
  avatarUrl,
  running,
  review,
  selected = false,
  render,
  ...props
}: TaskListRowProps) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        role: "listitem",
        className: cn(taskRowClassName, className),
        children: (
          <TaskListLanes
            taskId={taskId}
            status={<TaskStatusIcon status={status} label />}
            assignee={assignee}
            avatarUrl={avatarUrl}
            priority={priority}
            place={project ? (
              <>
                {project.icon ?? <TeamSquare color={project.teamColor} icon={project.teamIcon} size={12} />}
                <span className="truncate" title={project.name}>{project.name}</span>
              </>
            ) : null}
            due={due && overdue ? (
              <span className="flex items-center gap-1 font-medium text-warning">
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} className="size-3 shrink-0" aria-label="Overdue" />
                {due}
              </span>
            ) : due}
          >
            <span className="flex min-w-0 max-w-full items-center gap-2">
              {icon}
              <span
                title={title}
                className={cn(
                  "truncate text-sm font-medium",
                  status === "done" || status === "canceled" ? "text-muted-foreground" : "text-foreground"
                )}
              >
                {title}
              </span>
            </span>
            {running ? (
              <span
                data-slot="task-row-run"
                data-waiting={running.waiting ? "" : undefined}
                className={cn(
                  "flex max-w-full items-center gap-1 rounded-sm pr-1.5 pl-1 text-2xs font-medium",
                  running.waiting ? "bg-warning/10 text-warning" : "bg-tint text-foreground"
                )}
              >
                <HalftoneSea state="working" size="glyph" />
                <span className="truncate">{running.label ?? `${running.agentName} for ${running.startedFor}`}</span>
              </span>
            ) : review ? (
              <span className="max-w-full truncate rounded-sm bg-tint px-1.5 py-0.5 text-2xs font-medium text-tint-foreground">{review.label}</span>
            ) : null}
            {labels.map((label) => (
              <Badge key={label} variant="outline" className="max-w-full bg-background">
                <span className="truncate">{label}</span>
              </Badge>
            ))}
          </TaskListLanes>
        ),
      },
      props
    ),
    render,
    state: {
      slot: "task-list-row",
      status,
      selected,
    },
  })
}

export { TaskList, TaskListGroupHeader, TaskListLanes, TaskListRow, taskRowClassName }
export type { TaskListRowProject, TaskListRowProps, TaskListRowRun }
