"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { moveRovingFocus } from "@otterflo/ui/lib/roving"

/*
 * File tabs (Paper board 05, File tabs; W04 and W05): a 32 bar on the sidebar gray. The open tab
 * is white with a 2px blue line on top; the others are gray text over a hairline. A blue
 * dot means an agent changed the file, the blue spinner that one is writing it now. Panel
 * actions sit at the right end of the bar.
 *
 * Keys: Tab reaches the open tab; the left and right arrows, Home and End move between tabs;
 * Enter or Space opens the focused one, and Delete closes it.
 */

function FileTabs({
  className,
  children,
  actions,
  leadingInset = 0,
  ...props
}: React.ComponentProps<"div"> & {
  /** Ghost icon buttons at the right end (history, swap, expand, close). */
  actions?: React.ReactNode
  /** Empty room before the first tab, over the hairline (the Mac app's traffic lights). */
  leadingInset?: number
}) {
  return (
    <div data-slot="file-tabs" className={cn("flex h-8 shrink-0 bg-sidebar", className)} {...props}>
      {leadingInset > 0 ? <div aria-hidden className="shrink-0 border-b border-border" style={{ width: leadingInset }} /> : null}
      {/* Tabs scroll sideways when they don't fit; the actions never shrink. */}
      <div
        role="tablist"
        aria-orientation="horizontal"
        className="no-scrollbar flex min-w-0 overflow-x-auto"
        onKeyDown={(event) => {
          const moved = moveRovingFocus(event.currentTarget, "[role=tab]", event.nativeEvent, {
            orientation: "horizontal",
            wrap: true,
          })
          if (moved) event.preventDefault()
        }}
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY
        }}
      >
        {children}
      </div>
      <div aria-hidden className="min-w-6 flex-1 border-b border-border" />
      {actions ? (
        <div data-slot="file-tabs-actions" className="flex shrink-0 items-center gap-0.5 border-b border-border pr-1.5">
          {actions}
        </div>
      ) : null}
    </div>
  )
}

function FileTab({
  className,
  active = false,
  icon,
  label,
  signal,
  onSelect,
  onClose,
  closeLabel = "Close",
  title,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  active?: boolean
  /** The file's 14px icon. */
  icon?: React.ReactNode
  label: React.ReactNode
  /** A 6px dot or the 12px-high halftone sea after the name (agent changed it, unsaved, agent writing). */
  signal?: React.ReactNode
  onSelect?: () => void
  onClose?: () => void
  closeLabel?: string
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    // Bring the open tab into view when the tabs scroll.
    if (active) ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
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
      onClick={onSelect}
      onAuxClick={(event) => {
        // Middle click closes, as in editors.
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
          const tablist = event.currentTarget.closest<HTMLElement>("[role=tablist]")
          onClose()
          // The closed tab goes away: keep focus in the bar, on the tab that's open now, unless
          // something else took it (a dialog asking about unsaved changes).
          requestAnimationFrame(() => {
            if (!tablist?.isConnected) return
            const focused = tablist.ownerDocument.activeElement
            if (focused && focused !== tablist.ownerDocument.body && !tablist.contains(focused)) return
            tablist.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus()
          })
        }
      }}
      className={cn(
        "group/file-tab relative flex h-8 max-w-60 shrink-0 cursor-default items-center gap-2 border-r border-border text-sm font-medium whitespace-nowrap outline-none select-none [&_[data-slot=file-tab-icon]>svg]:size-3.5",
        active
          ? "bg-background pr-2 pl-3 text-foreground shadow-[inset_0_2px_0_var(--primary)] focus-visible:bg-accent [&_[data-slot=file-tab-icon]>svg:not([class*='text-'])]:text-foreground"
          : "border-b px-3 text-muted-foreground hover:text-foreground focus-visible:text-foreground [&_[data-slot=file-tab-icon]>svg:not([class*='text-'])]:text-muted-foreground",
        className
      )}
      {...props}
    >
      {icon ? (
        <span data-slot="file-tab-icon" className="flex shrink-0 items-center">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 truncate">{label}</span>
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
          className={cn(
            "flex size-[18px] shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground",
            // Other tabs show their close button on hover, over the end of the name, so tabs keep their width.
            !active &&
              "absolute right-1.5 bg-sidebar opacity-0 group-hover/file-tab:opacity-100 group-focus-visible/file-tab:opacity-100"
          )}
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

/** The 6px dot after a tab's name: blue when an agent changed the file, gray when you have unsaved changes. */
function FileTabDot({
  className,
  variant = "agent",
  label,
  ...props
}: React.ComponentProps<"span"> & { variant?: "agent" | "unsaved"; label?: string }) {
  return (
    <span
      role="img"
      aria-label={label ?? (variant === "agent" ? "Changed by an agent" : "Unsaved changes")}
      data-slot="file-tab-dot"
      data-variant={variant}
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        variant === "agent" ? "bg-agent" : "bg-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

export { FileTab, FileTabDot, FileTabs }
