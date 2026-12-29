/*
 * A field as high as its words. `field-sizing-content` does that in Chrome. The Mac app draws with the
 * Mac's own engine, and where that one doesn't know the property the field stays as high as its `rows`. There
 * its height is measured: now, and again when its width changes, since the words wrap elsewhere then. The
 * field's own `min-height` and `max-height` hold either way, and one with a corner to pull stays as someone left it.
 */

/** The height each field got here last. */
const given = new WeakMap<HTMLTextAreaElement, string>()

function fit(field: HTMLTextAreaElement) {
  if (field.style.height !== (given.get(field) ?? "")) return
  // For a moment it has no height, and a page scrolled further than what is left then would come back up.
  const scrolled: [holder: Element, top: number][] = []
  for (let holder = field.parentElement; holder; holder = holder.parentElement) if (holder.scrollTop > 0) scrolled.push([holder, holder.scrollTop])
  // A scroll bar beside the words would take room from them while they are measured.
  field.style.overflowY = "hidden"
  field.style.height = "0px"
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`
  field.style.overflowY = ""
  given.set(field, field.style.height)
  for (const [holder, top] of scrolled) holder.scrollTop = top
}

/** Call it once the field is there and after every change of its words. What it returns ends it. */
export function growWithWords(field: HTMLTextAreaElement): (() => void) | undefined {
  if (CSS.supports("field-sizing", "content")) return undefined
  fit(field)
  let width = field.offsetWidth
  const observer = new ResizeObserver(() => {
    if (field.offsetWidth === width) return
    width = field.offsetWidth
    // Hidden, it has no width and nothing to measure.
    if (width > 0) fit(field)
  })
  observer.observe(field)
  return () => observer.disconnect()
}
