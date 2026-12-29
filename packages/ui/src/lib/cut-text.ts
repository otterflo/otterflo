/*
 * A name that doesn't fit is cut with "…", and the browser's own tooltip shows it whole, but only
 * while it is cut: a tooltip that repeats the words under the pointer is in the way. Measured when
 * the pointer comes, so a list of 500 rows carries nothing extra.
 */

/**
 * On the text that may be cut: `<span {...CUT} className="truncate">`. Read in its own direction, so a
 * name in Arabic or Hebrew keeps its beginning and loses its end, as any other does. Text that fills its
 * row needs `text-left` around it, or such a name goes to the other side.
 */
export const CUT = { "data-cut": "", dir: "auto" } as const

/** On a part of such a text that is cut by itself, as in a file's name, which keeps its end (components/file-name.tsx). */
export const CUT_PART = { "data-cut-part": "" } as const

/** On a line that wraps and shows only its first line, so what has no room in it goes away whole: `<span {...ONE_LINE} className="flex h-lh flex-wrap overflow-clip">`. */
export const ONE_LINE = { "data-one-line": "" } as const

function isCut(text: HTMLElement): boolean {
  const part = text.querySelector("[data-cut-part]") ?? text
  if (part.scrollWidth > part.clientWidth) return true
  // Text of a few lines ("line-clamp-2") loses its end below, not at the side.
  if (part.scrollHeight > part.clientHeight && Number.parseInt(getComputedStyle(part).webkitLineClamp, 10) > 0) return true
  const line = text.closest<HTMLElement>("[data-one-line]")
  return line !== null && text.offsetTop >= line.offsetTop + line.clientHeight
}

/** What is cut in a row right now, whole, and null when everything shows. */
export function cutText(row: HTMLElement): string | null {
  const texts = [...(row.matches("[data-cut]") ? [row] : []), ...row.querySelectorAll<HTMLElement>("[data-cut]")]
  const cut = texts.flatMap((text) => (isCut(text) ? (text.textContent?.trim() ?? []) : []))
  return cut.length > 0 ? cut.join(" · ") : null
}

/** For the `onPointerEnter` of the link or button that holds the text. Not beside a `title` of your own: it would be replaced. */
export function showCutText({ currentTarget }: { currentTarget: HTMLElement }): void {
  const text = cutText(currentTarget)
  if (text) currentTarget.title = text
  else currentTarget.removeAttribute("title")
}
