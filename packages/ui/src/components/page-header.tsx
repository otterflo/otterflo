"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, HistoryIcon, MoreHorizontalIcon } from "@hugeicons/core-free-icons"

import { Button, type ButtonProps } from "@otterflo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu"
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { fitHeader } from "@otterflo/ui/lib/header-fit"

/*
 * The row on top of every page, 48 high: where you are, then at the right what the page needs, when it
 * last changed, ··· and ×. Its small buttons are 28px and their icons stand where the layout puts a bare
 * icon, so what is under the pointer is larger than what is drawn.
 */

/** Fits the header around it once more, for what is in it and can draw without it. */
const FitContext = React.createContext<() => void>(() => {})

/** Fits the header again whenever it draws, gets another width, or something in it does. */
function useFit(ref: React.RefObject<HTMLElement | null>, fit: () => void): void {
  React.useLayoutEffect(fit)
  React.useLayoutEffect(() => {
    const header = ref.current
    if (!header || typeof ResizeObserver === "undefined") return
    let frame = 0
    const observer = new ResizeObserver((entries) => {
      if (entries.some((entry) => entry.target === header)) return fitHeader(header)
      // Something in it changed by itself (a time that ticks, a font that came). On the next frame: changing it now would report it again.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fitHeader(header))
    })
    observer.observe(header)
    for (const part of header.children) observer.observe(part)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [ref])
}

function PageHeader({
  children,
  actions,
  onClose,
  closeLabel = "Close",
  className,
  ref,
  ...props
}: React.ComponentProps<"header"> & {
  /** What the page needs, then `HeaderTime`, then `HeaderButton` for ···. */
  actions?: React.ReactNode
  /** Shows × at the end. */
  onClose?: () => void
  /** What × closes, in its tooltip: "Close the page". */
  closeLabel?: string
}) {
  const own = React.useRef<HTMLElement | null>(null)
  const setRef = React.useCallback(
    (node: HTMLElement | null) => {
      own.current = node
      if (typeof ref === "function") ref(node)
      else if (ref) (ref as React.RefObject<HTMLElement | null>).current = node
    },
    [ref]
  )
  const fit = React.useCallback(() => {
    if (own.current) fitHeader(own.current)
  }, [])
  useFit(own, fit)
  return (
    <header
      ref={setRef}
      data-slot="page-header"
      className={cn(
        "group/page-header flex min-h-(--top-row) min-w-0 shrink-0 items-center gap-2 px-4 has-[>[data-slot=page-header-actions]>[data-header-button]]:pr-2.5",
        className
      )}
      {...props}
    >
      <div data-slot="page-header-places" className="flex min-w-0 flex-1 items-center gap-2">
        <FitContext value={fit}>{children}</FitContext>
      </div>
      {/* Always there, so it is watched when what the page needs comes later. */}
      <div
        data-slot="page-header-actions"
        // ··· stands a little further from a control with a ground of its own than from the time. By its variant: a menu's trigger puts its own slot in the control's place.
        className="flex shrink-0 items-center gap-2 empty:hidden [&>:is([data-slot=segmented],[data-variant]:not([data-variant=ghost],[data-variant=link]))+[data-header-button]]:ml-1"
      >
        {actions}
        {onClose ? <HeaderButton label={closeLabel} icon={Cancel01Icon} onClick={onClose} className="ml-0.5" /> : null}
      </div>
    </header>
  )
}

type Place = {
  icon?: PartIcon
  label: string
  render?: useRender.ComponentProps<"a">["render"]
  onClick?: React.MouseEventHandler<HTMLElement>
  /** What else could stand here, as `DropdownMenuItem`s: the other accounts of an app, the pages of Settings. The place opens them, in place of `render` and `onClick`. */
  menu?: React.ReactNode
  /** For more than a menu can hold, such as the list of open files. It gets the place as a button with a chevron and draws the popup around it. Only on the last place, in place of `menu`. */
  popup?: (place: React.ReactElement) => React.ReactNode
}

/**
 * Where you are, from the outside in. The last one is this page; the ones before it lead back with
 * `render`. A place with a `menu` has a chevron and opens it. In a header with no room for all of them
 * the outer ones wait behind "…".
 */
function Crumbs({ items, className, ...props }: Omit<React.ComponentProps<"nav">, "children"> & { items: readonly Place[] }) {
  const fit = React.use(FitContext)
  // A name that loads by itself draws this again and not the header.
  React.useLayoutEffect(fit)
  return (
    <nav aria-label="Breadcrumb" data-slot="crumbs" className={cn("min-w-0 flex-1 text-sm", className)} {...props}>
      <ol className="flex min-w-0 items-center gap-2">
        {items.length > 1 ? <FoldedPlaces places={items.slice(0, -1)} /> : null}
        {items.map((item, index) => {
          const last = index === items.length - 1
          return (
            <li key={index} data-place={last ? undefined : ""} className="flex min-w-0 items-center gap-2 data-folded:hidden">
              {index > 0 ? (
                <HugeiconsIcon
                  icon={ArrowRight01Icon}
                  strokeWidth={1.75}
                  aria-hidden
                  className={cn("size-3.5 shrink-0 text-muted-foreground", last && "group-data-[tight~=alone]/page-header:hidden")}
                />
              ) : null}
              <Crumb {...item} last={last} />
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** "…" where the outer places have no room, and a list of the ones that went. */
function FoldedPlaces({ places }: { places: readonly Place[] }) {
  const own = React.useRef<HTMLLIElement>(null)
  const [folded, setFolded] = React.useState(0)
  return (
    <li ref={own} className="hidden shrink-0 items-center group-data-[tight~=more]/page-header:flex">
      <DropdownMenu
        // The header measures and tells the page, not React, so which ones went is read when somebody asks.
        onOpenChange={(open) => {
          if (open) setFolded(own.current?.parentElement?.querySelectorAll("[data-folded]").length ?? 0)
        }}
      >
        <DropdownMenuTrigger render={<HeaderButton label="Where this is" icon="…" className="-mx-1.5" />} />
        <DropdownMenuContent>
          {places.slice(0, folded).map(({ icon, label, render, onClick, menu }, index) => {
            const words = (
              <>
                {icon ? <IconSlot icon={icon} /> : null}
                {label}
              </>
            )
            return menu ? (
              <DropdownMenuSub key={index}>
                <DropdownMenuSubTrigger>{words}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>{menu}</DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : (
              <DropdownMenuItem key={index} render={render as React.ComponentProps<typeof DropdownMenuItem>["render"]} onClick={onClick} disabled={!render && !onClick}>
                {words}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

function Crumb({ icon, label, render, onClick, menu, popup, last }: Place & { last: boolean }) {
  const opens = Boolean(menu || popup)
  const leads = Boolean(render || onClick || opens)
  const crumb = useRender({
    defaultTagName: "span",
    render: opens || (onClick && !render) ? <button type="button" /> : render,
    props: {
      "aria-current": last ? "page" : undefined,
      className: cn(
        "flex min-w-0 items-center gap-2 outline-none",
        last ? "font-medium text-foreground" : "text-muted-foreground",
        // A little past the words on every side, so they stay where they are.
        leads &&
          "-mx-1 -my-0.5 rounded-sm px-1 py-0.5 hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground"
      ),
      onClick: opens ? undefined : onClick,
      onPointerEnter: showCutText,
      children: (
        <>
          {icon ? <IconSlot icon={icon} /> : null}
          <span {...CUT} className="min-w-0 truncate">
            {label}
          </span>
          {opens ? <IconSlot icon={ArrowDown01Icon} size={12} className="-ml-0.5 text-muted-foreground" /> : null}
        </>
      ),
    },
    state: { slot: "crumb" },
  })
  if (popup) return popup(crumb)
  if (!menu) return crumb
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={crumb} />
      <DropdownMenuContent>{menu}</DropdownMenuContent>
    </DropdownMenu>
  )
}

/** When the page last changed. `label` is the whole of it, for the tooltip and for screen readers: "Changed by Riley Moore, Sunday at 4:40 PM". Leads to its history with `render` or `onClick`. */
function HeaderTime({
  time,
  label,
  render,
  className,
  ...props
}: Omit<useRender.ComponentProps<"button">, "children"> & {
  /** "9:04 AM", "Sun 4:40 PM". */
  time: string
  label: string
}) {
  const leads = Boolean(render || props.onClick)
  const element = useRender({
    defaultTagName: "span",
    render: render ?? (leads ? <button type="button" /> : undefined),
    props: mergeProps<"button">(
      {
        className: cn(
          "-ml-1.5 flex min-h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-sm whitespace-nowrap text-muted-foreground outline-none",
          leads &&
            "hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-pressed:bg-selected aria-pressed:text-foreground aria-pressed:hover:bg-selected-hover aria-pressed:focus-visible:bg-selected-hover",
          className
        ),
        children: (
          <>
            <IconSlot icon={HistoryIcon} size={15} />
            <span aria-hidden className="group-data-[tight~=time]/page-header:hidden">
              {time}
            </span>
            <span className="sr-only">{label}</span>
          </>
        ),
      },
      props
    ),
    state: { slot: "header-time" },
  })
  return (
    <Tooltip>
      <TooltipTrigger render={element} />
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * A small button in a header: ··· unless you pass another icon. Its name is its tooltip.
 * `<DropdownMenuTrigger render={<HeaderButton label="More" />} />`.
 */
function HeaderButton({ label, icon = MoreHorizontalIcon, className, ...props }: Omit<ButtonProps, "children" | "size" | "variant"> & { label: string; icon?: PartIcon }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon" aria-label={label} className={cn("-ml-1.5", className)} {...props} data-header-button="">
            <IconSlot icon={icon} />
          </Button>
        }
      />
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

export { Crumbs, HeaderButton, HeaderTime, PageHeader }
