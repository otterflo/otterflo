"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons"

import { AgentTile } from "@otterflo/ui/components/agent-tile"

/*
 * Version history (Paper board 05, Version history; W05 drawer). Every change is kept. Rows are
 * 28 high with radius 8: an agent's wand tile or a person's initial, "who · what", and when.
 * The version in view is tinted with indigo text; Rewind shows on hover. Group labels (Today,
 * This week) are 12px grey.
 */

function VersionGroupLabel({ className, first = false, ...props }: React.ComponentProps<"div"> & { first?: boolean }) {
  return (
    <div
      data-slot="version-group-label"
      className={cn("pb-1.5 pl-1.5 text-xs font-medium text-muted-foreground", first ? "pt-1" : "pt-3.5", className)}
      {...props}
    />
  )
}

/** Who made a version: a person's initial in a 20px circle, or an agent's 20px wand tile. */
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
  onSelect,
  onRewind,
  rewinding = false,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  /** "Claude Code for Priya" or "Sam Lee". */
  author: string
  /** An agent made it: wand tile instead of an initial. */
  agent?: boolean
  /** What changed: "4 dates", "created the file". */
  detail?: React.ReactNode
  /** "Now", "Fri", "Nov 3". */
  time: React.ReactNode
  selected?: boolean
  onSelect?: () => void
  /** Shown on hover. Leave out for the current version. */
  onRewind?: () => void
  rewinding?: boolean
}) {
  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      data-slot="version-row"
      data-selected={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        "group/version-row flex h-7 shrink-0 cursor-default items-center gap-2 rounded-md pr-2 pl-1.5 text-sm outline-none select-none hover:bg-accent",
        selected && "bg-tint text-tint-foreground hover:bg-tint",
        onRewind && "hover:pr-1",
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
          rewinding && "hidden"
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
            "hidden h-6 shrink-0 items-center gap-1 rounded-sm border border-border bg-background pr-2 pl-1.5 text-xs font-medium text-foreground outline-none hover:border-border-focus focus-visible:flex focus-visible:border-border-focus group-hover/version-row:flex disabled:opacity-60",
            rewinding && "flex"
          )}
        >
          <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={2} aria-hidden className="size-3" />
          {rewinding ? "Rewinding" : "Rewind"}
        </button>
      ) : null}
    </div>
  )
}

export { VersionAuthorMark, VersionGroupLabel, VersionRow }
