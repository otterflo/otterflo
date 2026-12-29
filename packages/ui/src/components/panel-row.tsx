"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon, ArrowRight01Icon, MoreHorizontalIcon, PlusSignIcon } from "@hugeicons/core-free-icons"

import { FileName } from "@otterflo/ui/components/file-name"
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { QUIET_LINKS, TALL_LINKS } from "@otterflo/ui/lib/quiet-links"
import { ROW_CHIPS } from "@otterflo/ui/lib/row-chips"
import { splitAria } from "@otterflo/ui/lib/split-aria"

/*
 * The side panel: its rows, the names of its sections and "+ New". A panel is an `@container/panel`,
 * on the element that has its full width (padding goes inside it), so rows know how much room there is.
 *
 * A row is one link or one button, laid over the whole of it. What else the row holds (the chevron,
 * `end`, `menu`) lies beside that link and above it, so each works on its own and no button sits
 * inside another. The menu shows on hover, on keyboard focus and while it is open. The count under it
 * fades but keeps its room, so nothing moves. On a touch screen, where nothing hovers, rows are 44 high
 * and the menu is always there, beside the count.
 */

type RowProps = Omit<React.ComponentProps<"div">, "children" | "onClick" | "onToggle"> & {
  /** The name is a file's: without room for all of it, it keeps its end. */
  file?: boolean
  /** Where the row leads, as an element that gets the row's props: `<Link to="/tasks" />`, or a menu's trigger. */
  render?: useRender.ComponentProps<"button">["render"]
  /** Without `render`, makes the row a button. */
  onClick?: React.MouseEventHandler<HTMLElement>
  selected?: boolean
  /** Something is dragged over the row and can land on it: blue, as in the tree, and not the ring of a thing you pointed at. */
  dropTarget?: boolean
  disabled?: boolean
  /** `RowButton`s over the end of the row, shown on hover, on keyboard focus and while their menu is open. */
  menu?: React.ReactNode
  /** Renaming in place: a field where the name was. The row leads nowhere meanwhile. */
  field?: React.ReactNode
}

/**
 * What the panel's rows and a team box's rows share. Everything a caller passes goes to the row's own
 * box (a context menu, dragging), except `aria-*`, which goes to the link or button in it.
 *
 * `--row` is the color the row has now, for its menu to have the same. `--row-on` is under the pointer
 * or the keyboard, `--row-picked` selected: the panel's grays, or what the team box around it says.
 */
function RowFrame({
  name,
  file = false,
  labelClassName,
  lead,
  icon,
  note,
  below,
  trailing,
  end,
  open,
  onToggle,
  chevron = false,
  render,
  onClick,
  selected = false,
  dropTarget = false,
  disabled = false,
  menu,
  field,
  className,
  ...props
}: RowProps & {
  name: string
  labelClassName?: string
  /** First in the link, for what stands in the row's own margin: a face, a dot for something new. The caller places it. */
  lead?: React.ReactNode
  icon?: PartIcon
  note?: React.ReactNode
  /** Under the name instead of `note`, for a line that is more than words. */
  below?: React.ReactNode
  /** In the link, after the name: counts and tags. */
  trailing?: React.ReactNode
  /** Beside the link: controls of their own. */
  end?: React.ReactNode
  open?: boolean
  onToggle?: () => void
  /** Keeps the chevron's room, also for a row that has nothing to open. */
  chevron?: boolean
}) {
  const { box, control } = splitAria(props)

  // A folder with nowhere to go opens and closes with a click anywhere on it.
  const toggles = open !== undefined && onToggle !== undefined && !render && !onClick
  const could = Boolean(render || onClick || toggles)
  const leads = could && !disabled && !field
  const drawnChevron =
    open === undefined ? null : <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />

  const link = useRender({
    defaultTagName: "div",
    render: disabled || field ? undefined : (render ?? (leads ? <button type="button" /> : undefined)),
    props: {
      "data-slot": "row-control",
      // Off, it is no link and no button anymore, and is still heard as one that can't be used now.
      role: disabled && could ? (render ? "link" : "button") : undefined,
      "aria-current": selected ? "true" : undefined,
      "aria-disabled": disabled ? true : undefined,
      "aria-expanded": toggles ? open : undefined,
      "aria-label": file && leads ? name : undefined,
      className: cn(
        "flex min-w-0 flex-1 gap-(--row-gap) self-stretch text-left outline-none",
        note ? "items-start pt-1.5 pb-2" : "items-center",
        leads && "after:absolute after:inset-0 after:rounded-[inherit]"
      ),
      onPointerEnter: showCutText,
      onClick: !leads ? undefined : toggles ? onToggle : onClick,
      ...control,
      children: (
        <>
          {lead}
          {icon ? (
            <span className="flex h-lh shrink-0 items-center text-muted-foreground">
              <IconSlot icon={icon} />
            </span>
          ) : null}
          <span className="min-w-0 flex-1">
            <span className="flex min-h-5 items-center gap-(--row-gap)">
              {field ?? (
                <span {...CUT} className={cn("min-w-0 flex-1 truncate", labelClassName)}>
                  {file ? <FileName name={name} /> : name}
                </span>
              )}
              {trailing ? (
                <span
                  data-slot="row-trailing"
                  className={cn(
                    "flex shrink-0 items-center gap-(--row-gap)",
                    // Wide enough for one button, so a cut name keeps its "…" beside the menu.
                    menu &&
                      "min-w-3.5 justify-end group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0 group-has-[[data-slot=row-menu]_[aria-expanded=true]]/row:opacity-0 pointer-coarse:opacity-100!"
                  )}
                >
                  {trailing}
                </span>
              ) : null}
            </span>
            {note ? (
              // With an icon or a tag in it, it keeps its order whatever its words are written in.
              <span {...CUT} dir={typeof note === "string" ? "auto" : undefined} className="block truncate text-[10px] leading-3.5 text-muted-foreground">
                {note}
              </span>
            ) : null}
            {below}
          </span>
        </>
      ),
    },
  })

  return (
    <div
      {...box}
      data-selected={selected ? "" : undefined}
      data-drop-target={dropTarget ? "" : undefined}
      className={cn(
        "group/row relative isolate flex min-h-7 min-w-0 items-center bg-(--row) pr-2 text-sm text-sidebar-foreground select-none pointer-coarse:min-h-11 [--row-gap:7px] [--row-on:var(--row-hover,var(--sidebar-accent))] [--row-picked:var(--row-selected,var(--selected-row))] [--row:transparent]",
        dropTarget
          ? "outline-[1.5px] -outline-offset-[1.5px] outline-link outline-solid [--row:var(--tint)]"
          : selected
            ? // With the keyboard on it the ground is too strong for quiet words in a team's color, so they are plain there.
              "[--row:var(--row-picked)] has-[:focus-visible]:[--row:color-mix(in_oklab,var(--row-picked),var(--foreground)_5%)] has-[:focus-visible]:[&_.text-muted-foreground]:text-foreground"
            : (leads || menu) && [
                "hover:[--row:var(--row-on)] has-[:focus-visible]:[--row:var(--row-on)] has-[>[data-slot=row-control]:active]:[--row:var(--row-picked)] has-[[data-popup-open]]:[--row:var(--row-on)] data-popup-open:[--row:var(--row-on)]",
                ROW_CHIPS,
              ],
        disabled && "opacity-50",
        className
      )}
    >
      {chevron ? (
        drawnChevron && onToggle && !toggles ? (
          <button
            type="button"
            data-slot="row-chevron"
            aria-expanded={open}
            aria-label={`${open ? "Collapse" : "Expand"} ${name}`}
            title={`${open ? "Collapse" : "Expand"} ${name}`}
            onClick={onToggle}
            className="relative z-10 -my-1 mr-[3px] -ml-1 flex size-[22px] shrink-0 items-center justify-center rounded-[5px] text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:bg-foreground/8 focus-visible:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1.5 pointer-coarse:after:-inset-y-[11px]"
          >
            {drawnChevron}
          </button>
        ) : (
          <span className="mr-[7px] flex w-3.5 shrink-0 justify-center text-muted-foreground">{drawnChevron}</span>
        )
      ) : null}
      {link}
      {menu ? (
        <span className="relative z-10 w-0 self-stretch pointer-coarse:w-auto">
          <span
            data-slot="row-menu"
            className={cn(
              "pointer-events-none absolute inset-y-0.5 right-0 flex items-center gap-0.5 opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-[:focus-visible]/row:pointer-events-auto group-has-[:focus-visible]/row:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:h-full pointer-coarse:bg-transparent pointer-coarse:bg-none pointer-coarse:opacity-100",
              // Over the count, or with none over the end of a long name, which fades out under it.
              trailing ? "bg-(--row) pl-0.5" : "bg-[linear-gradient(to_right,transparent,var(--row)_12px)] pl-4 forced-colors:bg-[Canvas]"
            )}
          >
            {menu}
          </span>
        </span>
      ) : null}
      {end ? (
        <span
          data-slot="row-end"
          className="pointer-events-none relative z-10 ml-(--row-gap) flex shrink-0 items-center gap-1.5 [&_:is(a,button,input,select,textarea,[tabindex],[data-slot=tooltip-trigger])]:pointer-events-auto"
        >
          {end}
        </span>
      ) : null}
    </div>
  )
}

/**
 * A row of the side panel: a view, a filter, a folder, a plugin. 28 high, or 48 with a `note` under the
 * name. Selected is gray, at the weight it had. `count` is part of the link; `end` is not, so a switch
 * there works by itself. With `open` it has a chevron, and its icon stands under those of the team boxes.
 */
function PanelRow({
  label,
  count,
  className,
  ...props
}: RowProps & {
  icon?: PartIcon
  label: string
  /** A second, small line. */
  note?: React.ReactNode
  /** "11", "6 open". Never cut. A 0 doesn't show; the word "0" does. */
  count?: React.ReactNode
  /** Controls or marks at the right end: a switch, a lock. Marks let clicks through to the row. */
  end?: React.ReactNode
  /** For a folder outside a team's box. Beside a link (`render`) the chevron opens it, without one the whole row. */
  open?: boolean
  onToggle?: () => void
}) {
  const folds = props.open !== undefined
  return (
    <RowFrame
      data-slot="panel-row"
      name={label}
      chevron={folds}
      trailing={hasCount(count) ? <RowCount>{count}</RowCount> : null}
      className={cn("rounded-md [--row-gap:8px]", folds ? "pl-[7px]" : "pl-[25px]", props.note ? "min-h-12" : null, className)}
      {...props}
    />
  )
}

/** Nothing to count is no count: a panel full of zeros says nothing. */
const hasCount = (count: React.ReactNode) => count !== undefined && count !== null && count !== false && count !== "" && count !== 0

function RowCount({ children }: { children: React.ReactNode }) {
  return (
    <span data-slot="row-count" className="shrink-0 text-muted-foreground">
      {children}
    </span>
  )
}

/**
 * A row's own small button, 20px with a 16px icon: ··· unless you pass another. For a row's `menu` and a
 * heading's `action`. The browser's tooltip, so a long list carries nothing extra.
 * `<DropdownMenuTrigger render={<RowButton label="More" />} />`.
 */
function RowButton({ label, icon = MoreHorizontalIcon, className, ...props }: Omit<React.ComponentProps<"button">, "children"> & { label: string; icon?: PartIcon }) {
  return (
    <button
      type="button"
      data-slot="row-button"
      aria-label={label}
      title={label}
      className={cn(
        "relative flex size-5 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground outline-none after:absolute after:inset-x-0 after:-inset-y-1 hover:bg-foreground/8 hover:text-foreground focus-visible:bg-foreground/8 focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-foreground/8 aria-expanded:text-foreground pointer-coarse:size-8 pointer-coarse:after:-inset-y-1.5",
        className
      )}
      {...props}
    >
      <IconSlot icon={icon} />
    </button>
  )
}

/**
 * A section's name in the side panel. At its right `note`, quiet words, `action`, always there, or `menu`,
 * shown on hover and on keyboard focus. With `open` the name folds the section: its chevron shows on
 * hover, on keyboard focus and while the section is closed. An `id` goes to the heading itself, for the
 * section's `aria-labelledby`; everything else to the row, such as dragging.
 */
function PanelHeading({
  as: Heading = "h3",
  id,
  children,
  note,
  action,
  menu,
  open,
  onToggle,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "onToggle"> & {
  as?: "h2" | "h3" | "h4"
  note?: React.ReactNode
  /** Always there: "See all" as a link, a `RowButton`, a dot for something new in a closed section. */
  action?: React.ReactNode
  menu?: React.ReactNode
  open?: boolean
  onToggle?: () => void
}) {
  const folds = open !== undefined && onToggle !== undefined
  return (
    <div
      data-slot="panel-heading"
      className={cn("group/heading flex min-w-0 items-center gap-2 pt-[18px] pr-2 pb-1.5 pl-1.5 text-xs text-muted-foreground", className)}
      {...props}
    >
      {folds ? (
        <Heading id={id} className="flex min-w-0 flex-1 font-medium">
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            onPointerEnter={showCutText}
            className="relative flex min-w-0 items-center gap-1 text-left outline-none after:absolute after:-inset-1.5 hover:text-foreground focus-visible:text-foreground pointer-coarse:after:-inset-y-[13px]"
          >
            <span {...CUT} className="min-w-0 truncate">
              {children}
            </span>
            <HugeiconsIcon
              icon={open ? ArrowDown01Icon : ArrowRight01Icon}
              strokeWidth={2}
              aria-hidden
              className={cn("size-3 shrink-0", open && "opacity-0 group-hover/heading:opacity-100 group-has-[:focus-visible]/heading:opacity-100 pointer-coarse:opacity-100")}
            />
          </button>
        </Heading>
      ) : (
        <Heading id={id} {...CUT} onPointerEnter={showCutText} className="min-w-0 flex-1 truncate text-left font-medium">
          {children}
        </Heading>
      )}
      {note || menu ? (
        <span className="relative flex shrink-0 items-center gap-1">
          {note ? (
            <span
              className={cn(
                menu &&
                  "group-hover/heading:opacity-0 group-has-[:focus-visible]/heading:opacity-0 group-has-[[data-slot=panel-heading-menu]_[aria-expanded=true]]/heading:opacity-0 pointer-coarse:opacity-100!"
              )}
            >
              {note}
            </span>
          ) : null}
          {menu ? (
            <span
              data-slot="panel-heading-menu"
              className="pointer-events-none absolute inset-y-0 right-0 flex items-center gap-0.5 opacity-0 group-hover/heading:pointer-events-auto group-hover/heading:opacity-100 group-has-[:focus-visible]/heading:pointer-events-auto group-has-[:focus-visible]/heading:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:-my-2 pointer-coarse:opacity-100"
            >
              {menu}
            </span>
          ) : null}
        </span>
      ) : null}
      {action ? <span className={cn("-my-px flex shrink-0 items-center gap-0.5", QUIET_LINKS, TALL_LINKS)}>{action}</span> : null}
    </div>
  )
}

/** "+ New", the one blue thing in a panel: a button, or what `render` says. `<DropdownMenuTrigger render={<PanelNew>New</PanelNew>} />`. */
function PanelNew({ icon = PlusSignIcon, className, children, render, ...props }: useRender.ComponentProps<"button"> & { icon?: PartIcon }) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        ...(render ? {} : { type: "button" as const }),
        className: cn(
          "flex min-h-7 w-full min-w-0 items-center gap-[7px] rounded-md pr-2 pl-[25px] text-left text-sm text-action outline-none pointer-coarse:min-h-11 hover:bg-sidebar-accent focus-visible:bg-sidebar-accent active:bg-selected-row disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-sidebar-accent",
          className
        ),
        onPointerEnter: showCutText,
        children: (
          <>
            <IconSlot icon={icon} className="text-muted-foreground" />
            <span {...CUT} className="min-w-0 truncate">
              {children}
            </span>
          </>
        ),
      },
      props
    ),
    state: { slot: "panel-new" },
  })
}

export { PanelHeading, PanelNew, PanelRow, RowButton, RowCount, RowFrame, hasCount }
export type { RowProps }
