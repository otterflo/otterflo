"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { moveRovingFocus, rowOver } from "@otterflo/ui/lib/roving"

/*
 * The files that are open, as a list under the name of the one in view (a header's last place opens it).
 * Rows are as high as a menu's. Every row has the same box, open or not, so nothing moves when another
 * one opens. Each row sits in an element with its id (`data-tab-id`), which is how a move names it.
 *
 * Keys: the up and down arrows, Home and End move between rows, ↵ or Space opens one, Delete closes it,
 * and ⌥ with an arrow moves it. A row can also be dragged, and a middle click closes it.
 */

const idOf = (target: EventTarget | null) => (target instanceof Element ? (target.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId ?? null) : null)
const tabOf = (list: HTMLElement, id: string) => list.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"] [role=tab]`)

function FileTabs({
  className,
  onMove,
  onKeyDown,
  ...props
}: React.ComponentProps<"div"> & {
  /** Puts one row in another's place. Without it, rows stay where they are. */
  onMove?: (id: string, over: string) => void
}) {
  const dragged = React.useRef<string | null>(null)
  const ref = React.useRef<HTMLDivElement>(null)
  const inList = React.useRef(false)
  // The row with the cursor went away (⌘W, a middle click): the cursor goes to the file that is open now.
  React.useLayoutEffect(() => {
    const list = ref.current
    if (inList.current && list && !list.contains(list.ownerDocument.activeElement)) list.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus()
  })
  return (
    <div
      ref={ref}
      role="tablist"
      aria-orientation="vertical"
      aria-label="Open files"
      data-slot="file-tabs"
      className={cn("flex flex-col", className)}
      onFocus={() => {
        inList.current = true
      }}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) inList.current = false
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.defaultPrevented) return
        const list = event.currentTarget
        const id = idOf(event.target)
        if (onMove && id && event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
          event.preventDefault()
          const over = rowOver(Array.from(list.querySelectorAll<HTMLElement>("[data-tab-id]"), (each) => each.dataset.tabId!), id, event)
          if (!over) return
          onMove(id, over)
          // A row that changes its place in the page loses the cursor.
          requestAnimationFrame(() => tabOf(list, id)?.focus())
          return
        }
        if (moveRovingFocus(list, "[role=tab]", event.nativeEvent, { wrap: true })) event.preventDefault()
      }}
      onDragStart={(event) => {
        dragged.current = onMove ? idOf(event.target) : null
        // A row that can't move isn't something to drag either.
        if (!dragged.current) return event.preventDefault()
        event.dataTransfer.effectAllowed = "move"
        // Firefox drags nothing that carries no data.
        event.dataTransfer.setData("text/plain", "")
      }}
      onDragOver={(event) => {
        if (!dragged.current) return
        event.preventDefault()
        const over = idOf(event.target)
        if (over && over !== dragged.current) onMove?.(dragged.current, over)
      }}
      onDrop={(event) => {
        if (dragged.current) event.preventDefault()
      }}
      onDragEnd={() => {
        dragged.current = null
      }}
      {...props}
    />
  )
}

function FileTab({
  className,
  active = false,
  icon,
  label,
  note,
  preview = false,
  signal,
  onSelect,
  onClose,
  closeLabel = "Close",
  title,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  active?: boolean
  /** The file's 16px icon. */
  icon?: React.ReactNode
  label: React.ReactNode
  /** What tells it from another one of the same name: its folder. */
  note?: React.ReactNode
  /** Opened by a single click in a tree, so the next one replaces it: its name in italic. */
  preview?: boolean
  /** After the name: who else is in it, the halftone sea while an agent writes it, a dot for what isn't saved. */
  signal?: React.ReactNode
  onSelect?: () => void
  onClose?: () => void
  closeLabel?: string
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: "nearest" })
  }, [active])

  return (
    <div
      ref={ref}
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      title={title}
      data-slot="file-tab"
      data-active={active ? "" : undefined}
      draggable
      onClick={onSelect}
      onAuxClick={(event) => {
        if (event.button === 1 && onClose) {
          event.preventDefault()
          onClose()
        }
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if ((event.key === "Enter" || event.key === " ") && onSelect) {
          event.preventDefault()
          onSelect()
          return
        }
        const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
        if (event.key === "Delete" && plain && onClose) {
          event.preventDefault()
          // This row goes away: the cursor goes to the one below first, or above the last.
          const rows = Array.from(event.currentTarget.closest("[role=tablist]")?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])
          const at = rows.indexOf(event.currentTarget)
          ;(rows[at + 1] ?? rows[at - 1])?.focus()
          onClose()
        }
      }}
      className={cn(
        "group/file-tab flex h-[30px] shrink-0 cursor-default items-center gap-2 rounded-sm pr-1 pl-1.5 text-sm whitespace-nowrap text-foreground outline-none select-none [&_[data-slot=file-tab-icon]>svg]:size-4",
        active ? "bg-selected" : "hover:bg-accent focus-visible:bg-accent",
        className
      )}
      {...props}
    >
      {icon ? (
        <span data-slot="file-tab-icon" className="flex shrink-0 items-center">
          {icon}
        </span>
      ) : null}
      {/* Both styles laid in one cell, the unused one hidden: the cell is as wide as the wider. The
          end padding leaves room for an italic last letter's slant, which truncate would clip. */}
      <span data-slot="file-tab-label" data-preview={preview ? "" : undefined} className="grid min-w-0">
        <span className={cn("col-start-1 row-start-1 min-w-0 truncate pr-[0.15em]", preview && "italic")}>{label}</span>
        <span aria-hidden className={cn("invisible col-start-1 row-start-1 min-w-0 truncate pr-[0.15em]", !preview && "italic")}>
          {label}
        </span>
      </span>
      {note ? (
        <span data-slot="file-tab-note" className="min-w-0 shrink-[2] truncate text-xs text-muted-foreground">
          {note}
        </span>
      ) : null}
      <span className="min-w-2 flex-1" />
      {signal ? (
        <span data-slot="file-tab-signal" className="flex shrink-0 items-center">
          {signal}
        </span>
      ) : null}
      {onClose ? (
        <button
          type="button"
          aria-label={closeLabel}
          data-slot="file-tab-close"
          tabIndex={-1}
          onClick={(event) => {
            event.stopPropagation()
            onClose()
          }}
          className="flex size-[22px] shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 outline-none group-hover/file-tab:opacity-100 group-focus-visible/file-tab:opacity-100 hover:bg-selected hover:text-foreground"
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

/** The 6px dot of a file with changes that aren't saved yet. */
function FileTabDot({ className, label = "Not saved", ...props }: React.ComponentProps<"span"> & { label?: string }) {
  return <span role="img" aria-label={label} title={label} data-slot="file-tab-dot" className={cn("size-1.5 shrink-0 rounded-full bg-muted-foreground", className)} {...props} />
}

export { FileTab, FileTabDot, FileTabs }
