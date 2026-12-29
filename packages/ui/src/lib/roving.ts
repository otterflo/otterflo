/*
 * Roving focus for lists and tab bars: one item takes Tab, and the arrow keys move focus between
 * the items (WAI-ARIA "roving tabindex"). Home and End jump to the ends.
 */

export type RovingOrientation = "vertical" | "horizontal"

/**
 * The index focus moves to for `key`, from `index` (-1 when no item has focus), or null when the
 * key isn't a move. Vertical lists use the up and down arrows, horizontal bars left and right.
 * `wrap` goes round from the last item to the first, as tab bars do.
 */
export function rovingIndex(
  key: string,
  index: number,
  count: number,
  { orientation = "vertical", wrap = false }: { orientation?: RovingOrientation; wrap?: boolean } = {}
): number | null {
  if (count === 0) return null
  const back = orientation === "vertical" ? "ArrowUp" : "ArrowLeft"
  const forward = orientation === "vertical" ? "ArrowDown" : "ArrowRight"
  switch (key) {
    case forward:
      if (index < 0) return 0
      return index + 1 < count ? index + 1 : wrap ? 0 : count - 1
    case back:
      if (index < 0) return count - 1
      return index > 0 ? index - 1 : wrap ? count - 1 : 0
    case "Home":
      return 0
    case "End":
      return count - 1
    default:
      return null
  }
}

/**
 * Moves focus among the items under `container` that match `selector`, for a keydown there.
 * Returns whether the key moved focus, so the caller can `preventDefault` (no page scroll).
 */
export function moveRovingFocus(
  container: HTMLElement,
  selector: string,
  event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">,
  options?: { orientation?: RovingOrientation; wrap?: boolean }
): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector))
  const active = container.ownerDocument.activeElement
  const index = items.findIndex((item) => item === active || item.contains(active))
  const next = rovingIndex(event.key, index, items.length, options)
  if (next === null) return false
  items[next]?.focus()
  items[next]?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
  return true
}

/**
 * The row whose place a row takes with ⌥ and an arrow, or null: at the ends, and for any other key.
 * For lists people put in an order of their own.
 */
export function rowOver(ids: readonly string[], id: string, event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">): string | null {
  const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0
  if (!step || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null
  const from = ids.indexOf(id)
  return from < 0 ? null : (ids[from + step] ?? null)
}
