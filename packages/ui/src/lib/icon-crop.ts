/*
 * How large an icon is drawn in its slot. A colorful drawing has air around it, so only the middle
 * of it fills the slot, and in a row it reaches a little past it. An icon someone picked is cropped
 * the same way, which makes it as large as the colorful ones beside it.
 */

// How many of a drawing's units fill a slot, by its size in pixels: the small line under a chat's
// title, the line under a title on Home, a row, the left menu. A slot between two of them gets a
// crop in between.
const CROPS = [
  [11, 22],
  [14, 22.4],
  [16, 18.96],
  [28, 24.22],
] as const

const round = (value: number) => Math.round(value * 100) / 100

export function cropFor(slot: number): number {
  const next = CROPS.findIndex(([size]) => slot <= size)
  if (next === 0) return CROPS[0][1]
  if (next === -1) return CROPS[CROPS.length - 1]![1]
  const [from, start] = CROPS[next - 1]!
  const [to, end] = CROPS[next]!
  return round(start + ((end - start) * (slot - from)) / (to - from))
}

/** The viewBox that shows `units` around the middle of a drawing on a grid of 24 or 32. */
export function cropBox(grid: 24 | 32, units: number): string {
  const start = round(grid / 2 - units / 2)
  return `${start} ${start} ${units} ${units}`
}

/** How many units wide the drawings are inside their air, on average: colorful ones, and the solid marks and outlines people pick. */
const INK = 20.4

/** How wide a colorful icon looks in a slot, in pixels, for something that isn't drawn on a grid: an emoji, a picture. */
export function inkFor(slot: number): number {
  return round((INK * slot) / cropFor(slot))
}

// `size-3.5`, `size-[18px]`. A size with a prefix (`sm:size-7`, `[&>svg]:size-7`) isn't this icon's.
const SIZE_CLASS = /^size-(?:\[([\d.]+)px\]|([\d.]+))$/

/** The slot's side in pixels as a size class gives it, the last one of several. */
export function slotOf(className: string | undefined): number | undefined {
  let slot: number | undefined
  for (const name of className?.split(/\s+/) ?? []) {
    const [, px, steps] = SIZE_CLASS.exec(name) ?? []
    if (px) slot = Number(px)
    else if (steps) slot = Number(steps) * 4
  }
  return slot
}
