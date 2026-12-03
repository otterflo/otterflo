"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon } from "@hugeicons/core-free-icons"

import { TaskStatusIcon } from "@otterflo/ui/components/task-icons"
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks"

/** The 24px "+" at the end of a column or group header: muted, fills gray on hover. */
function TaskAddButton({ className, label, ...props }: React.ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-slot="task-add-button"
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground",
        className
      )}
      {...props}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} className="size-3.5" aria-hidden />
    </button>
  )
}

type BoardColumnHeaderProps = React.ComponentProps<"div"> & {
  status: TaskStatus
  /** Defaults to the status name. */
  title?: React.ReactNode
  count?: number
  /** Shows the "+" that adds a task in this status. */
  onAdd?: () => void
  /** Before the "+": a column's own menu, such as Run all. */
  actions?: React.ReactNode
  /** On its own, outside a lane: a 34px bar with its own line and radius 10. */
  standalone?: boolean
}

/** A column's header: status, name, count and "+" (Paper board 07). */
function BoardColumnHeader({
  status,
  title,
  count,
  onAdd,
  actions,
  standalone = false,
  className,
  ...props
}: BoardColumnHeaderProps) {
  const name = title ?? taskStatusLabels[status]
  return (
    <div
      data-slot="board-column-header"
      className={cn(
        "flex shrink-0 items-center gap-1.5",
        standalone
          ? "h-[34px] rounded-lg border border-border bg-sidebar pr-1.5 pl-3"
          : "h-8 pl-1.5",
        className
      )}
      {...props}
    >
      <TaskStatusIcon status={status} className="size-3.5" />
      <span className="text-sm font-semibold whitespace-nowrap text-foreground">{name}</span>
      <span className="min-w-0 flex-1 text-sm text-muted-foreground tabular-nums">{count}</span>
      {actions}
      {onAdd ? (
        <TaskAddButton
          label={`New task in ${typeof name === "string" ? name : taskStatusLabels[status]}`}
          onClick={onAdd}
        />
      ) : null}
    </div>
  )
}

/*
 * Board column (Paper board 07): a gray lane with a 1px line, radius 12, 6 inside. The header
 * carries the status, name, count and "+" to add a task in that status.
 */
function BoardColumn({
  status,
  title,
  count,
  onAdd,
  actions,
  footer,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> &
  Pick<BoardColumnHeaderProps, "status" | "title" | "count" | "onAdd" | "actions"> & {
    /** Under the cards, such as "6 more this week". */
    footer?: React.ReactNode
  }) {
  return (
    <section
      data-slot="board-column"
      data-status={status}
      aria-label={typeof title === "string" ? title : taskStatusLabels[status]}
      className={cn(
        "flex w-[216px] shrink-0 flex-col gap-1.5 rounded-xl border border-border bg-sidebar px-1.5 pt-0.5 pb-1.5",
        className
      )}
      {...props}
    >
      <BoardColumnHeader status={status} title={title} count={count} onAdd={onAdd} actions={actions} />
      {children}
      {footer ? (
        <div className="flex h-7 items-center justify-center text-xs font-medium text-muted-foreground">{footer}</div>
      ) : null}
    </section>
  )
}

export { BoardColumn, BoardColumnHeader, TaskAddButton }
