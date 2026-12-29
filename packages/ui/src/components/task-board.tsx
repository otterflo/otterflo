"use client"

import type * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons"
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks"

/** The small quiet buttons at the end of a column's or a group's heading. */
const HEADING_BUTTON =
  "flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground pointer-coarse:size-8"

/** Shown while the pointer or the keyboard is on the column or the group, and while a menu in it is open. Where nothing hovers it is always there. */
const ON_GROUP =
  "opacity-0 group-hover/tasks:opacity-100 group-has-[:focus-visible]/tasks:opacity-100 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100"

/** "+" in the heading of a column or a group: a new task there. */
function TaskAddButton({ className, label, ...props }: Omit<React.ComponentProps<"button">, "children"> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} data-slot="task-add-button" className={cn(HEADING_BUTTON, className)} {...props}>
      <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} className="size-3.5" aria-hidden />
    </button>
  )
}

/**
 * Columns beside each other, 208 wide and up to 320 where there is room. Where there isn't, the board
 * moves sideways and stops at a column. It is the scroll area for both directions, so a column's heading
 * stays in view over its cards.
 */
function Board({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="board" className={cn("min-h-0 flex-1 snap-x snap-proximity scroll-px-6 overflow-auto", className)} {...props}>
      {/* 4 above the columns: the ground of the one that takes a card reaches that far. */}
      <div className="grid min-h-full w-fit min-w-full auto-cols-[minmax(208px,320px)] grid-flow-col gap-x-3.5 px-6 pt-1 pb-6">{children}</div>
    </div>
  )
}

/**
 * One column of a board: its status, its name, how many, and its cards, 10 apart. It has no ground of its
 * own. `lit` is for a card that would land in it.
 */
function BoardColumn({
  status,
  title,
  mark,
  count,
  onAdd,
  onClose,
  actions,
  lit = false,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  status?: TaskStatus
  /** The status by default. */
  title?: string
  /** The status's own by default. */
  mark?: PartIcon
  /** Left out until it is known. */
  count?: React.ReactNode
  /** Shows "+", which makes a task with this status. */
  onAdd?: () => void
  /** Shows ×: a column that was opened from a quiet line closes again. */
  onClose?: () => void
  /** Before "+": the column's own menu. */
  actions?: React.ReactNode
  lit?: boolean
}) {
  const name = title ?? (status ? taskStatusLabels[status] : "")
  return (
    <section
      data-slot="board-column"
      data-status={status}
      data-lit={lit ? "" : undefined}
      aria-label={name}
      className={cn(
        "group/tasks relative isolate flex min-w-0 snap-start flex-col gap-2.5 [--ground:var(--background)]",
        // The ground of a column that takes the card reaches a little past it, so the cards don't touch its edge.
        lit &&
          "[--ground:color-mix(in_oklab,var(--tint)_55%,var(--background))] before:pointer-events-none before:absolute before:-inset-x-1.5 before:-top-1 before:-bottom-1.5 before:-z-1 before:rounded-xl before:bg-(--ground)",
        className
      )}
      {...props}
    >
      <div data-slot="board-column-heading" className="sticky top-0 z-20 -mb-2.5 flex h-[34px] shrink-0 items-start gap-2 bg-(--ground) px-0.5">
        <span className="flex h-6 min-w-0 flex-1 items-center gap-2">
          <IconSlot icon={mark ?? (status ? <TaskStatusIcon status={status} className="size-3.5" /> : null)} size={14} />
          <h2 className="truncate text-sm font-medium text-foreground">{name}</h2>
          {count !== undefined && count !== null ? <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{count}</span> : null}
        </span>
        <span className={cn("flex h-6 shrink-0 items-center", ON_GROUP)}>
          {actions}
          {onAdd ? <TaskAddButton label={`New task in ${name}`} onClick={onAdd} /> : null}
          {onClose ? (
            <button type="button" data-slot="close-column" aria-label={`Close ${name}`} title={`Close ${name}`} onClick={onClose} className={HEADING_BUTTON}>
              <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </span>
      </div>
      {children}
    </section>
  )
}

export { Board, BoardColumn, HEADING_BUTTON, ON_GROUP, TaskAddButton }
