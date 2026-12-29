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
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"

/*
 * The rows of a tree: 28px on desktop, 44px on touch screens, 16px per level, 9px corners.
 * Fixed slots: chevron, icon, name, then the trailing signal or meta at the right edge (the same
 * edge on every row, with hover actions laid over it). Team folders are medium, files regular.
 * The selected row is a step stronger than hover, at the weight and color it has unselected
 * (docs/design.md, "Type"). Blue is only for a row that would take a drop.
 *
 * A name that is plain text is cut where it ends, also one written from the right, and shows whole in
 * the browser's tooltip while it is cut. A row with a `title` keeps that one. A row with more than a
 * name in it puts `CUT` (../lib/cut-text) on the text that may be cut.
 *
 * Its colors are those of the side panel's other rows (./panel-row): the panel's grays, or what the
 * team box around it says. `--row` is the color it has now, for what lies over its end. A box says with
 * `--row-rest` what is behind a row at rest. With the keyboard on a button in it, or that button's menu
 * open, the row answers as it does itself, and so does a team's box around a row that is alone in it.
 */

/** The pinned rows, tree and loading placeholders share a single pitch. */
export const TREE_ROW_HEIGHT = "h-7 pointer-coarse:h-11"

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

/**
 * How far in a row starts: 4px inside a team's box. A list with no box around it sets `--tree-start`
 * to 7px, so that its icons stand under those in the boxes.
 */
const START = "var(--tree-start, 4px)"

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
   * right edge, which fades out under them, so they take no room and nothing moves. On a touch
   * screen, where nothing hovers, they are always there, beside the signal.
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
        onPointerEnter: props.title === undefined ? showCutText : undefined,
        className: cn(
          TREE_ROW_HEIGHT,
          "group/tree-row flex min-w-0 shrink-0 cursor-default items-center gap-[7px] rounded-[9px] bg-(--row) pr-2 text-sm text-sidebar-foreground outline-none select-none [--row-on:var(--row-hover,var(--sidebar-accent))] [--row-picked:var(--row-selected,var(--selected-row))]",
          dropTarget
            ? "outline-[1.5px] -outline-offset-[1.5px] outline-link outline-solid [--row:var(--tint)]"
            : selected
              ? "[--row:var(--row-picked)] focus-visible:[--row:color-mix(in_oklab,var(--row-picked),var(--foreground)_5%)] has-[[data-slot=tree-actions]_:focus-visible]:[--row:color-mix(in_oklab,var(--row-picked),var(--foreground)_5%)]"
              : "[--row:var(--row-rest,transparent)] hover:[--row:var(--row-on)] focus-visible:[--row:var(--row-on)] data-menu-open:[--row:var(--row-on)] has-[[data-slot=tree-actions]_:is(:focus-visible,[data-popup-open])]:[--row:var(--row-on)]",
          // With the focus a selected row is a step darker still, too dark for quiet words in a team's box.
          selected &&
            "text-foreground focus-visible:[&_.text-muted-foreground]:text-foreground has-[[data-slot=tree-actions]_:focus-visible]:[&_.text-muted-foreground]:text-foreground [&_[data-slot=tree-icon]>svg:not([class*='text-'])]:text-foreground",
          strong && "font-medium",
          className
        ),
        style: { paddingLeft: depth === 0 ? START : `calc(${START} + ${depth * INDENT}px)`, ...style },
        children: (
          <>
            <span
              data-slot="tree-chevron"
              // 14 wide, and 22 to the pointer.
              className="-mx-1 flex h-full w-[22px] shrink-0 items-center justify-center"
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
              {typeof children === "string" ? (
                <span {...CUT} className="truncate">
                  {children}
                </span>
              ) : (
                children
              )}
            </span>
            {presence ? (
              <span data-slot="tree-presence" className="flex shrink-0 items-center empty:hidden">
                {presence}
              </span>
            ) : null}
            {trailing || actions ? (
              // With nothing at the end, the name goes as far as it would without the actions. As high as
              // the row, so that the actions' ground covers the name's end and not only a line of it.
              <span data-slot="tree-end" className={cn("relative flex shrink-0 items-center justify-end self-stretch", !trailing && "-ml-[7px] pointer-coarse:ml-0")}>
                {trailing ? (
                  <span
                    data-slot="tree-trailing"
                    className={cn(
                      "flex min-w-0 items-center justify-end",
                      actions &&
                        "group-hover/tree-row:opacity-0 group-focus-visible/tree-row:opacity-0 group-has-[:focus-visible]/tree-row:opacity-0 group-has-[[data-slot=tree-actions]_[aria-expanded=true]]/tree-row:opacity-0 group-data-menu-open/tree-row:opacity-0 pointer-coarse:opacity-100!"
                    )}
                  >
                    {trailing}
                  </span>
                ) : null}
                {actions ? (
                  <span
                    data-slot="tree-actions"
                    className={cn(
                      "pointer-events-none absolute inset-y-0 right-0 flex items-center gap-0.5 opacity-0 group-hover/tree-row:pointer-events-auto group-hover/tree-row:opacity-100 group-focus-visible/tree-row:pointer-events-auto group-focus-visible/tree-row:opacity-100 group-has-[:focus-visible]/tree-row:pointer-events-auto group-has-[:focus-visible]/tree-row:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100 group-data-menu-open/tree-row:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:bg-transparent pointer-coarse:bg-none pointer-coarse:opacity-100",
                      // Over the signal, or with none over the end of a long name, which fades out under it.
                      trailing ? "bg-(--row) pl-1" : "bg-[linear-gradient(to_right,transparent,var(--row)_12px)] pl-4 pointer-coarse:pl-1 forced-colors:bg-[Canvas]"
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
        "-ml-1 h-5 w-full min-w-0 rounded-[4px] border border-border-focus bg-field px-1 text-sm font-normal text-foreground outline-none selection:bg-primary/18",
        className
      )}
      {...props}
    />
  )
}

/** An agent changed the file: a 6px dot in the main color. */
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
