"use client"

import type * as React from "react"
import { cn } from "cn"
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { ON_GROUP, TaskAddButton } from "@otterflo/ui/components/task-board"
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons"
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks"

/**
 * Tasks under one heading, in a list on a page: a status, or a name of the page's own ("Waiting for you").
 * The heading is 32 high and stays in view over its rows. With `onToggle` it folds them, and "+" makes a
 * task with that status. The rows are the caller's, each a `listitem`, only there while the group is open.
 */
function TaskGroup({
  status,
  title,
  mark,
  count,
  open = true,
  onToggle,
  onAdd,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title" | "onToggle"> & {
  status?: TaskStatus
  /** The status by default. */
  title?: string
  /** The status's own by default. */
  mark?: PartIcon
  count?: React.ReactNode
  open?: boolean
  onToggle?: () => void
  /** Shows "+" while the pointer or the keyboard is in the group. */
  onAdd?: () => void
}) {
  const name = title ?? (status ? taskStatusLabels[status] : "")
  const own = mark ?? (status ? <TaskStatusIcon status={status} className="size-3.5" /> : null)
  const heading = (
    <>
      {onToggle ? <IconSlot icon={open ? ArrowDown01Icon : ArrowRight01Icon} size={14} className="text-muted-foreground" /> : null}
      {own ? <IconSlot icon={own} size={14} /> : null}
      <span className="truncate text-sm font-medium text-foreground">{name}</span>
      {count !== undefined && count !== null ? <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{count}</span> : null}
    </>
  )
  return (
    <section data-slot="task-group" data-status={status} aria-label={name} className={cn("group/tasks flex min-w-0 flex-col not-first:mt-4", className)} {...props}>
      <div data-slot="task-group-heading" className="sticky top-0 z-20 flex h-8 shrink-0 items-center gap-2 bg-background">
        <h2 className="flex min-w-0 flex-1">
          {onToggle ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={onToggle}
              className="flex h-8 max-w-full min-w-0 items-center gap-2 rounded-md px-1 text-left outline-none hover:bg-accent focus-visible:bg-accent"
            >
              {heading}
            </button>
          ) : (
            <span className="flex h-8 min-w-0 items-center gap-2 px-1">{heading}</span>
          )}
        </h2>
        {onAdd ? (
          <span className={cn("flex shrink-0 items-center", ON_GROUP)}>
            <TaskAddButton label={`New task in ${name}`} onClick={onAdd} />
          </span>
        ) : null}
      </div>
      {open ? (
        <div role="list" aria-label={name}>
          {children}
        </div>
      ) : null}
    </section>
  )
}

export { TaskGroup }
