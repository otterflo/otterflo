"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { moveRovingFocus } from "@otterflo/ui/lib/roving"

/*
 * File tabs (Paper board 05, File tabs; W04 and W05; browser-style since 2026-12-08): a 40 bar on
 * the sidebar gray with a hairline at its bottom. Tabs, 34 high, sit 6px below its top, side by side
 * with no gap, with rounded tops (8) and square bottoms. With nothing before them, the first tab
 * starts at the pane's left edge, its left hairline on the pane's divider (the founder, 2026-12-13;
 * that rule is in globals.css). The open tab is a card in the
 * content's color with a hairline on its top and sides, and no line under it, so it runs into the
 * page below; the others are gray text with no fill, a muted fill on hover. Every tab has the same
 * box (border, padding, weight, room for ✕), so opening one moves nothing; only colors change. A
 * blue dot means an agent changed the file, the blue spinner that one is writing it
 * now. Panel actions sit at the right end of the bar, centered on it.
 *
 * Keys: Tab reaches the open tab; the left and right arrows, Home and End move between tabs;
 * Enter or Space opens the focused one, and Delete closes it.
 */

function FileTabs({
  className,
  children,
  actions,
  leadingInset = 0,
  leading,
  ...props
}: React.ComponentProps<"div"> & {
  /** Ghost icon buttons at the right end (history, swap, expand, close). */
  actions?: React.ReactNode
  /** Empty room before the first tab, over the hairline (the Mac app's traffic lights). */
  leadingInset?: number
  /** Before the first tab, centered on the bar (the side panel's reopen button while it's closed). */
  leading?: React.ReactNode
}) {
  return (
    <div
      data-slot="file-tabs"
      className={cn(
        // The hairline along the bar's bottom, which the open tab covers.
        "relative flex h-10 shrink-0 bg-sidebar after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border",
        className
      )}
      {...props}
    >
      {leadingInset > 0 ? <div aria-hidden data-slot="file-tabs-inset" className="shrink-0" style={{ width: leadingInset }} /> : null}
      {/* Right after the inset on the Mac, 8px in elsewhere: where an open side panel has the same button.
          Gone when it renders nothing (the reopen button while the panel is open). */}
      {leading ? (
        <div data-slot="file-tabs-leading" className={cn("flex shrink-0 items-center pr-1.5 empty:hidden", leadingInset > 0 ? "" : "pl-2")}>
          {leading}
        </div>
      ) : null}
      {/* Tabs scroll sideways when they don't fit; the actions never shrink. */}
      <div
        role="tablist"
        aria-orientation="horizontal"
        className="no-scrollbar flex min-w-0 items-end overflow-x-auto pt-1.5"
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
      <div aria-hidden className="min-w-6 flex-1" />
      {actions ? (
        <div data-slot="file-tabs-actions" className="flex shrink-0 items-center gap-0.5 pr-1.5">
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
  preview = false,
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
  /**
   * The preview tab (opened by a single click in a tree; the next one replaces it): its name in
   * italic. The name's room is the wider of its upright and italic widths, so the tab's box is the
   * same either way.
   */
  preview?: boolean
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
                // One box for every tab, open or not (no layout shift on selecting one): the same border,
        // padding and weight, and room kept for ✕. Only colors change.
        "group/file-tab relative flex h-[34px] max-w-60 shrink-0 cursor-default items-center gap-2 rounded-t-lg border border-b-0 pr-2 pl-3 text-sm font-medium whitespace-nowrap outline-none select-none [&_[data-slot=file-tab-icon]>svg]:size-3.5",
        active
          ? // Above the bar's hairline, which it hides: the card runs into the page below.
            "z-[1] border-border bg-background text-foreground focus-visible:bg-accent [&_[data-slot=file-tab-icon]>svg:not([class*='text-'])]:text-foreground"
          : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground [&_[data-slot=file-tab-icon]>svg:not([class*='text-'])]:text-muted-foreground",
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
            // Other tabs keep its room and show it on hover or focus, so no tab changes size when it opens.
            !active && "opacity-0 group-hover/file-tab:opacity-100 group-focus-visible/file-tab:opacity-100"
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
