"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { Alert02Icon } from "@hugeicons/core-free-icons"

import { Badge } from "@otterflo/ui/components/badge"
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea"
import { TaskAddButton } from "@otterflo/ui/components/task-board"
import { TaskAssigneeMark } from "@otterflo/ui/components/task-card"
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons"
import { TeamSquare } from "@otterflo/ui/components/team-square"
import { taskStatusLabels, type TaskAssignee, type TaskPriority, type TaskStatus } from "@otterflo/ui/lib/tasks"

/*
 * List view (Paper board 07): 34-high rows with hairlines between, grouped under 32-high
 * headers. Fixed lanes so columns line up: status, ID, title, then project, urgent flag, date
 * and assignee on the right.
 */

/** The list's frame: radius 12 with a 1px line. Put group headers and rows inside. */
function TaskList({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="list"
      data-slot="task-list"
      className={cn("flex flex-col overflow-hidden rounded-xl border border-border", className)}
      {...props}
    />
  )
}

/** A group header: the sidebar gray with status, name, count and "+". */
function TaskListGroupHeader({
  status,
  title,
  count,
  onAdd,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  status: TaskStatus
  title?: React.ReactNode
  count?: number
  onAdd?: () => void
}) {
  const name = title ?? taskStatusLabels[status]
  return (
    <div
      data-slot="task-list-group-header"
      className={cn(
        "flex h-8 shrink-0 items-center gap-2 border-b border-border bg-sidebar pr-2 pl-3 last:border-b-0",
        className
      )}
      {...props}
    >
      <TaskStatusIcon status={status} className="size-3.5" />
      <span className="text-sm font-semibold whitespace-nowrap text-foreground">{name}</span>
      <span className="min-w-0 flex-1 text-sm text-muted-foreground tabular-nums">{count}</span>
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
  /** Lists show only urgent. */
  priority?: TaskPriority
  /** Already formatted, such as `Dec 4`. */
  due?: string | null
  /** Overdue dates turn yellow with a warning triangle. */
  overdue?: boolean
  labels?: readonly string[]
  project?: TaskListRowProject | null
  assignee?: TaskAssignee | null
  avatarUrl?: string
  /** An agent working on it: an indigo chip after the title, with the halftone sea. */
  running?: TaskListRowRun | null
  /** Waiting for review: an indigo chip after the title, such as "Alex to review · 3 files". */
  review?: { label: string } | null
  selected?: boolean
}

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
        className: cn(
          "group/task-row flex h-[34px] shrink-0 items-center gap-2.5 border-b border-border px-3 text-left transition-colors outline-none last:border-b-0 hover:bg-accent focus-visible:bg-accent data-selected:bg-tint data-selected:focus-visible:bg-tint-hover",
          className
        ),
        children: (
          <>
            <span className="flex w-4 shrink-0 justify-center">
              <TaskStatusIcon status={status} label className="size-3.5" />
            </span>
            {icon ? <span className="-ml-1 flex w-4 shrink-0 justify-center">{icon}</span> : null}
            <span className="w-[52px] shrink-0 truncate text-xs text-muted-foreground">{taskId}</span>
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className={cn(
                  "truncate text-sm font-medium",
                  status === "done" || status === "canceled" ? "text-muted-foreground" : "text-foreground"
                )}
              >
                {title}
              </span>
              {running ? (
                <span
                  data-slot="task-row-run"
                  data-waiting={running.waiting ? "" : undefined}
                  className={cn(
                    "flex h-[18px] shrink-0 items-center gap-[5px] rounded-sm pr-1.5 pl-1 text-2xs font-medium whitespace-nowrap",
                    running.waiting ? "bg-warning/10 text-warning" : "bg-tint text-tint-foreground"
                  )}
                >
                  {/* Waiting for a person keeps the sea; the words turn amber. */}
                  <HalftoneSea state="working" size="glyph" />
                  {running.label ?? `${running.agentName} for ${running.startedFor}`}
                </span>
              ) : review ? (
                <span className="flex h-[18px] shrink-0 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium whitespace-nowrap text-tint-foreground">
                  {review.label}
                </span>
              ) : null}
              {labels.map((label) => (
                <Badge key={label} variant="outline" className="bg-background">
                  {label}
                </Badge>
              ))}
            </span>
            <span className="flex w-[132px] shrink-0 items-center gap-1.5">
              {project ? (
                <>
                  {project.icon ?? <TeamSquare color={project.teamColor} icon={project.teamIcon} size={12} />}
                  <span className="truncate text-xs text-muted-foreground">{project.name}</span>
                </>
              ) : null}
            </span>
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              {priority === "urgent" ? <TaskPriorityIcon priority="urgent" label className="size-3.5" /> : null}
            </span>
            <span
              className={cn(
                "flex w-16 shrink-0 items-center justify-end gap-1 text-xs whitespace-nowrap",
                overdue ? "font-medium text-warning" : "text-muted-foreground"
              )}
            >
              {due && overdue ? (
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} className="size-3 shrink-0" aria-label="Overdue" />
              ) : null}
              {due}
            </span>
            <span className="flex size-5 shrink-0 items-center justify-center">
              {assignee ? (
                <TaskAssigneeMark assignee={assignee} avatarUrl={avatarUrl} />
              ) : (
                <span aria-label="No assignee" className="size-5 rounded-full border border-dashed border-border-focus" />
              )}
            </span>
          </>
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

export { TaskList, TaskListGroupHeader, TaskListRow }
export type { TaskListRowProject, TaskListRowProps, TaskListRowRun }
