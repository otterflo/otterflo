/*
 * A small box that comes and takes the keyboard gives it back when it goes: to what had it before, so Tab
 * goes on from there and not from the top of the page. Dialogs and menus do this by themselves.
 */

/** Where the keyboard was before it came into a box. Kept with the box, since React may start an effect twice. */
const before = new WeakMap<HTMLElement, HTMLElement>()

/** Call it when the box appears, before its field takes focus, and what it returns when the box goes. */
export function giveFocusBack(box: HTMLElement): () => void {
  const onFocusIn = ({ relatedTarget }: FocusEvent) => {
    const from = relatedTarget as HTMLElement | null
    if (from && !box.contains(from)) before.set(box, from)
  }
  box.addEventListener("focusin", onFocusIn)
  return () => {
    box.removeEventListener("focusin", onFocusIn)
    const page = box.ownerDocument
    if (!box.contains(page.activeElement)) return
    // Once it is gone. Whoever took the keyboard meanwhile keeps it.
    queueMicrotask(() => {
      const from = before.get(box)
      if (!box.isConnected && from?.isConnected && (page.activeElement === null || page.activeElement === page.body)) from.focus()
    })
  }
}

/** What a menu's `finalFocus` may be when it is a rule: `true` is back to the menu's button, `false` nowhere. */
type FocusRule<How> = (how: How) => boolean | HTMLElement | null | void

/** Something outside every menu has the keyboard: a window or a field that one of the menu's items opened. */
function takenMeanwhile(): boolean {
  const at = document.activeElement
  return at !== null && at !== document.body && at.closest("[data-slot$=menu-content], [data-slot$=menu-sub-content]") === null
}

/**
 * A menu's `finalFocus`, so that "back to the button" is said only while nothing else has the keyboard. A menu goes
 * a moment after its item ran, and without a rule it leaves the keyboard to what the item opened. With one it doesn't
 * look: Rename would open its window, and its field would lose the keyboard again before a letter was typed.
 */
export function afterMenu<Focus>(finalFocus: Focus): Focus {
  if (typeof finalFocus !== "function") return finalFocus
  const rule = finalFocus as unknown as FocusRule<unknown>
  const kept: FocusRule<unknown> = (how) => {
    const to = rule(how)
    return to === true && takenMeanwhile() ? false : to
  }
  return kept as Focus
}
