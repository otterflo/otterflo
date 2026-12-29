/*
 * A page's header makes room by itself. What it gives up, in this order, until every name fits: the
 * places before the last one, from the outside in, which "…" then holds; the words of the last change; the
 * words of a view switch whose items have icons. Only then is the last place cut. How much room there is
 * depends on the names, so it is measured and not a width.
 *
 * What went is written on the header (`data-tight`, words that its parts read:
 * `group-data-[tight~=time]/page-header:hidden`) and on each place (`data-folded`). Not React state: it
 * changes nothing but what shows, and it is settled before the browser paints.
 */

/** What the last place's name keeps beside "…", about nine letters. With less, it gets that room too. */
const LEAST_NAME = 72

/** Gives up one thing after the other, and stops as soon as everything fits. */
export function fitHeader(header: HTMLElement): void {
  const places = Array.from(header.querySelectorAll<HTMLElement>("[data-place]"))
  const names = Array.from(header.querySelectorAll<HTMLElement>("[data-slot=page-header-places] [data-cut]"))
  const write = (...words: string[]) => {
    header.dataset.tight = words.join(" ")
  }
  const fits = () => header.scrollWidth <= header.clientWidth && names.every((name) => name.scrollWidth <= name.clientWidth)

  // Also from an element that was a place and is the page itself now.
  for (const place of header.querySelectorAll<HTMLElement>("[data-folded]")) delete place.dataset.folded
  write()
  if (fits()) return

  for (const place of places) {
    place.dataset.folded = ""
    write("more")
    if (fits()) return
  }
  const more = places.length > 0 ? ["more"] : []
  write(...more, "time")
  if (fits()) return
  write(...more, "time", "views")
  if (fits() || more.length === 0) return

  if (names.at(-1)!.clientWidth < LEAST_NAME) write("time", "views", "alone")
}
