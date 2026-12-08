"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons"

import { AgentTile } from "@otterflo/ui/components/agent-tile"
import { moveRovingFocus } from "@otterflo/ui/lib/roving"

/*
 * Version history (Paper board 05, Version history; W05 drawer). Every change is kept. Rows are
 * 28 high with radius 8: an agent's sparkle tile or a person's initial, "who · what", and when.
 * The version in view is tinted with blue text; Rewind shows on hover and on keyboard focus.
 * Group labels (Today, This week) are 12px gray.
 *
 * Keys: Tab reaches one row (the version in view), the up and down arrows, Home and End move
 * between rows, Enter or Space opens the focused version, and Tab goes on to its Rewind.
 */

/** The rows' listbox: it moves focus between them with the arrow keys. */
function VersionList({ className, onKeyDown, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="listbox"
      data-slot="version-list"
      className={className}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.defaultPrevented) return
        const moved = moveRovingFocus(event.currentTarget, "[data-slot=version-row]", event.nativeEvent)
        if (moved) event.preventDefault()
      }}
      {...props}
    />
  )
}

function VersionGroupLabel({ className, first = false, ...props }: React.ComponentProps<"div"> & { first?: boolean }) {
  return (
    <div
      data-slot="version-group-label"
      className={cn("pb-1.5 pl-1.5 text-xs font-medium text-muted-foreground", first ? "pt-1" : "pt-3.5", className)}
      {...props}
    />
  )
}

/** Who made a version: a person's initial in a 20px circle, or an agent's 20px sparkle tile. */
function VersionAuthorMark({ name, agent }: { name: string; agent?: boolean }) {
  if (agent) return <AgentTile size="sm" />
  const initial = name.trim().charAt(0).toUpperCase() || "?"
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-background text-[10px] leading-3 font-semibold text-foreground"
    >
      {initial}
    </span>
  )
}

function VersionRow({
  className,
  author,
  agent = false,
  detail,
  time,
  selected = false,
  tabbable = selected,
  onSelect,
  onRewind,
  rewinding = false,
  onKeyDown,
  onFocus,
  onBlur,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  /** "Claude Code for Alex" or "Sam Taylor". */
  author: string
  /** An agent made it: sparkle tile instead of an initial. */
  agent?: boolean
  /** What changed: "4 dates", "created the file". */
  detail?: React.ReactNode
  /** "Now", "Fri", "Nov 3". */
  time: React.ReactNode
  selected?: boolean
  /** The row Tab reaches in its list: the selected one, or the first when none is. */
  tabbable?: boolean
  onSelect?: () => void
  /** Shown on hover and keyboard focus. Leave out for the current version. */
  onRewind?: () => void
  rewinding?: boolean
}) {
  // Keyboard focus on the row or its Rewind shows Rewind. This is state, not a CSS focus rule: when
  // Tab moves from the row to Rewind, the browser checks Rewind is still shown after the row
  // blurs, and a rule keyed to the row's focus would hide it in that moment.
  const [keyboard, setKeyboard] = React.useState(false)
  const actions = Boolean(onRewind) && (keyboard || rewinding)
  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={tabbable ? 0 : -1}
      data-slot="version-row"
      data-selected={selected ? "true" : undefined}
      onClick={onSelect}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.defaultPrevented || event.target !== event.currentTarget) return
        if ((event.key === "Enter" || event.key === " ") && onSelect) {
          event.preventDefault()
          onSelect()
        }
      }}
      onFocus={(event) => {
        onFocus?.(event)
        if (event.target.matches(":focus-visible")) setKeyboard(true)
      }}
      onBlur={(event) => {
        onBlur?.(event)
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setKeyboard(false)
      }}
      data-actions={actions ? "" : undefined}
      className={cn(
        "group/version-row flex h-7 shrink-0 cursor-default items-center gap-2 rounded-md pr-2 pl-1.5 text-sm outline-none select-none hover:bg-accent focus-visible:bg-accent",
        selected && "bg-tint text-tint-foreground hover:bg-tint focus-visible:bg-tint-hover",
        onRewind && "hover:pr-1 data-actions:pr-1",
        className
      )}
      {...props}
    >
      <VersionAuthorMark name={author} agent={agent} />
      <span className={cn("min-w-0 flex-1 truncate", !selected && "text-foreground")}>
        <span className="font-medium">{author}</span>
        {detail ? <span> · {detail}</span> : null}
      </span>
      <span
        className={cn(
          "shrink-0 text-xs",
          selected ? "text-tint-foreground" : "text-muted-foreground",
          onRewind && "group-hover/version-row:hidden",
          actions && "hidden"
        )}
      >
        {time}
      </span>
      {onRewind ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onRewind()
          }}
          disabled={rewinding}
          className={cn(
            "hidden h-6 shrink-0 items-center gap-1 rounded-sm border border-border bg-background pr-2 pl-1.5 text-xs font-medium text-foreground outline-none hover:border-border-focus focus-visible:border-border-focus group-hover/version-row:flex disabled:opacity-60",
            actions && "flex"
          )}
        >
          <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={2} aria-hidden className="size-3" />
          {rewinding ? "Rewinding" : "Rewind"}
        </button>
      ) : null}
    </div>
  )
}

export { VersionAuthorMark, VersionGroupLabel, VersionList, VersionRow }
