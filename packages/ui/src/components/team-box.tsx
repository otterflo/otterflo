"use client"

import * as React from "react"
import { cn } from "cn"

import type { PartIcon } from "@otterflo/ui/components/icon-slot"
import { hasCount, RowCount, RowFrame, type RowProps } from "@otterflo/ui/components/panel-row"
import { WorkingDots } from "@otterflo/ui/components/working-dots"

/*
 * A team folder in the side panel: everything in it sits in one box of the team's own faint color. In a
 * tree the box opens and holds rows; as a filter it is only its head. Boxes are 4px apart.
 *
 * `vars` gives the colors, `--team-box` and `--team-selected`, each right in light and in dark. What the
 * pointer or the keyboard is on is halfway between the two.
 */

const SelectedContext = React.createContext(false)

/** The box. `selected` is for a filter: the whole box takes the stronger color. */
function TeamBox({
  vars,
  selected = false,
  className,
  style,
  ...props
}: React.ComponentProps<"div"> & {
  /** The team's colors as CSS variables. */
  vars: React.CSSProperties
  selected?: boolean
}) {
  return (
    <SelectedContext value={selected}>
      <div
        data-slot="team-box"
        className={cn(
          "flex min-w-0 flex-col rounded-xl p-[3px] [--row-hover:color-mix(in_oklab,var(--team-box),var(--team-selected))] [--row-selected:var(--team-selected)]",
          // A head alone fills its box, so the whole box answers the pointer, the keyboard and a menu that is open
          // on it or in it, not a smaller one inside it.
          selected
            ? "bg-(--team-selected) [--row-strong:color-mix(in_oklab,var(--team-selected),var(--foreground)_5%)] has-[>[data-box-head]:only-child:focus-visible]:bg-(--row-strong) has-[>[data-box-head]:only-child_:focus-visible]:bg-(--row-strong)"
            : "bg-(--team-box) has-[>[data-box-head]:only-child:hover]:bg-(--row-hover) has-[>[data-box-head]:only-child:is(:focus-visible,[data-popup-open])]:bg-(--row-hover) has-[>[data-box-head]:only-child_:is(:focus-visible,[data-popup-open])]:bg-(--row-hover)",
          className
        )}
        style={{ ...vars, ...style }}
        {...props}
      />
    </SelectedContext>
  )
}

/**
 * The folder's own row, in medium. With `open` it has a chevron: beside a link (`render`) the chevron
 * opens the box and the row goes to the folder; without one the whole row opens it. A filter has no
 * `open`, and keeps the chevron's room.
 */
function TeamBoxHead({
  name,
  count,
  logos,
  selected,
  className,
  ...props
}: Omit<RowProps, "field"> & {
  icon: PartIcon
  name: string
  open?: boolean
  onToggle?: () => void
  /** The tools connected to the folder, as 16px logos. */
  logos?: React.ReactNode
  /** "4", "6 open". Never cut, and a 0 doesn't show. */
  count?: React.ReactNode
}) {
  const inSelected = React.use(SelectedContext)
  return (
    <RowFrame
      data-slot="team-box-head"
      name={name}
      labelClassName="font-medium"
      chevron
      selected={selected ?? inSelected}
      trailing={
        logos || hasCount(count) ? (
          <>
            {logos ? <span className="flex items-center gap-[7px] [&>img]:size-4 [&>svg]:size-4">{logos}</span> : null}
            {hasCount(count) ? <RowCount>{count}</RowCount> : null}
          </>
        ) : null
      }
      className={cn("rounded-[9px] pl-1", className)}
      {...props}
      // Not its slot, which a context menu's trigger replaces.
      data-box-head=""
    />
  )
}

/**
 * Something in the folder: a folder, a file, a project. Each level is 16px further in, and what holds
 * others has a chevron (`open`). Without an icon its name stands under the name of what holds it.
 */
function TeamBoxRow({
  level = 1,
  label,
  count,
  tag,
  working = false,
  className,
  style,
  ...props
}: RowProps & {
  /** 1 for what is right in the team folder. */
  level?: number
  open?: boolean
  onToggle?: () => void
  icon?: PartIcon
  label: string
  /** "4", "6 open". Never cut, and a 0 doesn't show. */
  count?: React.ReactNode
  /** A `Tag size="row"`, or another small mark. Never cut. */
  tag?: React.ReactNode
  /** An agent is working on it; words say more ("Otterflo is writing this"). */
  working?: boolean | string
}) {
  return (
    <RowFrame
      data-slot="team-box-row"
      name={label}
      chevron
      trailing={
        tag || working || hasCount(count) ? (
          <>
            {tag}
            {working ? <WorkingDots label={typeof working === "string" ? working : undefined} /> : null}
            {hasCount(count) ? <RowCount>{count}</RowCount> : null}
          </>
        ) : null
      }
      className={cn("rounded-[9px]", className)}
      style={{ paddingLeft: 4 + 16 * level + (props.icon || props.open !== undefined ? 0 : 7), ...style }}
      {...props}
    />
  )
}

export { TeamBox, TeamBoxHead, TeamBoxRow }
