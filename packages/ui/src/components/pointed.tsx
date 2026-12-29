"use client"

import * as React from "react"
import { cn } from "cn"

/**
 * The ring round the thing you pointed at, on the thing's own edge so nothing moves. Class names, for
 * anything that takes them; `Pointable` puts them on by itself.
 */
const pointedRing = "outline-[1.5px] -outline-offset-[1.5px] outline-primary outline-solid"

/** A link, a button or a field inside the thing, which keeps its own click. */
const CONTROLS = "a, button, input, textarea, select, summary, label, [role=button], [role=menuitem], [role=checkbox], [role=switch], [contenteditable=true]"

/** Whether a click was meant for something in the thing, or ended a selection of its text. */
function clickIsTaken({ target, currentTarget }: React.MouseEvent<HTMLElement>): boolean {
  // In a menu that a button of the thing opened. It lies elsewhere on the page, but React hands its clicks up to here too.
  if (!currentTarget.contains(target as Node)) return true
  const control = target instanceof Element ? target.closest(CONTROLS) : null
  if (control && control !== currentTarget && currentTarget.contains(control)) return true
  const selection = window.getSelection()
  return Boolean(selection && !selection.isCollapsed && currentTarget.contains(selection.anchorNode))
}

/**
 * A thing on a page you can point at, to say what you want done with it: a paragraph, a rule, a shape, a
 * card. A click anywhere on it points at it, except on its own links and buttons, and the keyboard and
 * screen readers get a button named `label`. Pointing never sends anything. Give it the thing's own
 * corner radius (`className="rounded-lg"`): the ring follows it.
 */
function Pointable({
  pointed = false,
  label,
  onPoint,
  className,
  onClick,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  pointed?: boolean
  /** What it is, as the message box will say it: "The second rule". */
  label: string
  onPoint: () => void
}) {
  return (
    <div
      data-slot="pointable"
      data-pointed={pointed ? "" : undefined}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented && !clickIsTaken(event)) onPoint()
      }}
      className={cn(
        "relative cursor-default rounded-sm",
        pointed
          ? cn(pointedRing, "has-[>[data-slot=pointable-button]:focus-visible]:bg-primary/8")
          : "-outline-offset-[1.5px] outline-primary/40 hover:outline-[1.5px] hover:outline-solid has-[>[data-slot=pointable-button]:focus-visible]:outline-[1.5px] has-[>[data-slot=pointable-button]:focus-visible]:outline-solid",
        className
      )}
      {...props}
    >
      <button type="button" data-slot="pointable-button" aria-pressed={pointed} aria-label={label} onClick={onPoint} className="sr-only" />
      {children}
    </div>
  )
}

export { Pointable, pointedRing }
