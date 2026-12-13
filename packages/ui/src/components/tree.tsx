"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowReloadHorizontalIcon,
  ArrowRight01Icon,
  SquareLock02Icon,
} from "@hugeicons/core-free-icons"

import { HalftoneSea } from "@otterflo/ui/components/halftone-sea"

/*
 * First Light navigation rows: 26px on desktop, 44px on touch screens, 16px per level.
 * Fixed slots: chevron, icon, name, then the trailing signal or meta at the right edge (the same
 * edge on every row, with hover actions laid over it). Team folders are medium, files regular.
 * The selected row is the blue tint with blue text and icon in light, the foreground in dark
 * (`selected-foreground`: no blue text in dark), at the weight it has unselected (docs/design.md,
 * "Type"); hover fills gray.
 */

/** The pinned rows, tree, chat list and loading placeholders share a single pitch. */
export const TREE_ROW_HEIGHT = "h-[26px] pointer-coarse:h-11"

function Tree({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="tree"
      data-slot="tree"
      className={cn("flex min-w-0 flex-col", className)}
      {...props}
    />
  )
}

const INDENT = 16
const BASE_PADDING = 4

type TreeRowProps = useRender.ComponentProps<"div"> & {
  /** Nesting level: 0 for team folders. Each level indents 16px. */
  depth?: number
  /** `true` or `false` for folders (the chevron points down or right); leave out for files. */
  expanded?: boolean
  selected?: boolean
  /** A drop target while something is dragged over it. */
  dropTarget?: boolean
  /** Team folders and folders with something new read medium. */
  strong?: boolean
  /** The 16px icon for a team folder, plugin or file. */
  icon?: React.ReactNode
  /**
   * What the row says at its right end: one signal (`TreeAgentDot`, `TreeAgentWorking`,
   * `TreeSyncing`, `TreeReadOnly`) or a short meta (a teamspace's name, a sharer's avatar). Every
   * row's trailing ends at the same right edge, and takes no room when there's none.
   */
  trailing?: React.ReactNode
  /**
   * Buttons that show on hover or keyboard focus (···, open): laid over the trailing slot at the
   * right edge, which fades out under them, so they take no room and nothing moves.
   */
  actions?: React.ReactNode
  /** Who else has the file open (the live view's tiny faces), before the trailing signal. */
  presence?: React.ReactNode
  /** Called when the chevron is clicked. Without it, the chevron is only drawn. */
  onToggle?: (event: React.MouseEvent) => void
}

function TreeRow({
  className,
  depth = 0,
  expanded,
  selected = false,
  dropTarget = false,
  strong = false,
  icon,
  trailing,
  actions,
  presence,
  onToggle,
  children,
  render,
  style,
  ...props
}: TreeRowProps) {
  const chevron =
    expanded === undefined ? null : (
      <HugeiconsIcon
        icon={expanded ? ArrowDown01Icon : ArrowRight01Icon}
        strokeWidth={1.75}
        aria-hidden
        className="size-3.5 text-muted-foreground"
      />
    )

  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        role: "treeitem",
        "aria-level": depth + 1,
        "aria-expanded": expanded,
        "aria-selected": selected,
        className: cn(
          TREE_ROW_HEIGHT,
          "group/tree-row flex min-w-0 shrink-0 cursor-default items-center gap-1.5 rounded-sm pr-1.5 text-sm text-sidebar-foreground outline-none select-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent",
          strong && "font-medium",
          selected &&
            "bg-tint text-selected-foreground hover:bg-tint focus-visible:bg-tint-hover [--folder-fill:var(--tint-hover)] [&_[data-slot=tree-icon]>svg:not([class*='text-'])]:text-selected-foreground",
          dropTarget && "bg-tint hover:bg-tint",
          className
        ),
        style: { paddingLeft: BASE_PADDING + depth * INDENT, ...style },
        children: (
          <>
            <span
              data-slot="tree-chevron"
              className="flex h-full w-4 shrink-0 items-center justify-center"
              onClick={
                onToggle
                  ? (event) => {
                      event.stopPropagation()
                      onToggle(event)
                    }
                  : undefined
              }
            >
              {chevron}
            </span>
            {icon ? (
              <span
                data-slot="tree-icon"
                className="flex size-4 shrink-0 items-center justify-center [&>svg]:size-4 [&>svg:not([class*='text-'])]:text-muted-foreground"
              >
                {icon}
              </span>
            ) : null}
            <span data-slot="tree-label" className="flex min-w-0 flex-1 items-center truncate">
              {children}
            </span>
            {presence ? (
              <span data-slot="tree-presence" className="flex shrink-0 items-center empty:hidden">
                {presence}
              </span>
            ) : null}
            {trailing || actions ? (
              <span data-slot="tree-end" className="relative flex shrink-0 items-center justify-end">
                {trailing ? (
                  <span
                    data-slot="tree-trailing"
                    className={cn(
                      "flex min-w-0 items-center justify-end",
                      actions &&
                        "group-focus-within/tree-row:opacity-0 group-hover/tree-row:opacity-0 group-has-[[data-slot=tree-actions]_[aria-expanded=true]]/tree-row:opacity-0"
                    )}
                  >
                    {trailing}
                  </span>
                ) : null}
                {actions ? (
                  <span
                    data-slot="tree-actions"
                    className={cn(
                      "pointer-events-none absolute inset-y-0 right-0 flex items-center gap-0.5 rounded-[4px] pl-1 opacity-0 group-focus-within/tree-row:pointer-events-auto group-focus-within/tree-row:opacity-100 group-hover/tree-row:pointer-events-auto group-hover/tree-row:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100",
                      // Over the end of a long name: in the row's own hover or selected color.
                      selected ? "bg-tint" : "bg-sidebar-accent"
                    )}
                  >
                    {actions}
                  </span>
                ) : null}
              </span>
            ) : null}
          </>
        ),
      },
      props
    ),
    render,
    state: {
      slot: "tree-row",
      selected,
    },
  })
}

/** Renaming or naming a new item in place: a 20px field inside the row. */
function TreeRowInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      data-slot="tree-row-input"
      spellCheck={false}
      autoComplete="off"
      className={cn(
        "-ml-1 h-5 w-full min-w-0 rounded-[4px] border border-border-focus bg-background px-1 text-sm font-normal text-foreground outline-none selection:bg-primary/25 dark:selection:bg-primary/60",
        className
      )}
      {...props}
    />
  )
}

/** An agent changed the file and it waits for Keep or Rewind: a 6px blue dot. */
function TreeAgentDot({ className, label = "Changed by an agent", ...props }: React.ComponentProps<"span"> & { label?: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      data-slot="tree-agent-dot"
      className={cn("size-1.5 shrink-0 rounded-full bg-agent", className)}
      {...props}
    />
  )
}

/** An agent is writing the file now: the halftone sea, filling the 16px signal slot. */
function TreeAgentWorking({ className, label = "An agent is working on this" }: { className?: string; label?: string }) {
  return <HalftoneSea state="working" size="glyph" label={label} className={className} />
}

/** Coming in from a tool, a laptop or an upload. */
function TreeSyncing({ className, label = "Syncing" }: { className?: string; label?: string }) {
  return (
    <HugeiconsIcon
      icon={ArrowReloadHorizontalIcon}
      strokeWidth={1.75}
      role="img"
      aria-label={label}
      className={cn("size-3.5 text-muted-foreground", className)}
    />
  )
}

/** You can read it, not change it. */
function TreeReadOnly({ className, label = "Read-only" }: { className?: string; label?: string }) {
  return (
    <HugeiconsIcon
      icon={SquareLock02Icon}
      strokeWidth={2}
      role="img"
      aria-label={label}
      className={cn("size-3 text-muted-foreground", className)}
    />
  )
}

export { Tree, TreeAgentDot, TreeAgentWorking, TreeReadOnly, TreeRow, TreeRowInput, TreeSyncing }
export type { TreeRowProps }
