import type * as React from "react"

import { moveRovingFocus } from "@otterflo/ui/lib/roving"

/** The rows of a side panel that lead somewhere. One that is off or is being renamed is neither a link nor a button. */
const ROWS = ":is(a, button)[data-slot=row-control]"

/** Where these keys move the cursor or change what is chosen. */
const FIELDS = "input, textarea, select, [contenteditable=true]"

/**
 * For a side panel's `onKeyDown`: the up and down arrows, Home and End move between its rows. Every row
 * still has its own stop for Tab. It leaves a field's keys to the field, and those of a menu that a row
 * opened to the menu: React hands them to the panel too, though the menu isn't in it.
 */
export function moveRowFocus(
  event: Pick<React.KeyboardEvent<HTMLElement>, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "currentTarget" | "target" | "defaultPrevented" | "preventDefault">
): void {
  const target = event.target as Element
  if (event.defaultPrevented || !event.currentTarget.contains(target) || target.closest(FIELDS)) return
  if (moveRovingFocus(event.currentTarget, ROWS, event)) event.preventDefault()
}
