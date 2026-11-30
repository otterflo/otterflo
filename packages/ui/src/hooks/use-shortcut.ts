import * as React from "react"

import {
  detectPlatform,
  isEditableTarget,
  matchesShortcut,
  parseShortcut,
  worksWhileTyping,
} from "@otterflo/ui/lib/shortcuts"

/**
 * Marks a surface (dialog, sheet, card, panel, bar, page) that owns the shortcuts of the buttons
 * inside it. Values: `""` for a surface, `"modal"` for dialogs and sheets, `"page"` for a page's
 * main content (`<ShortcutScope page>`).
 */
export const SHORTCUT_SCOPE_ATTRIBUTE = "data-shortcut-scope"
const MODAL_SCOPE = `[${SHORTCUT_SCOPE_ATTRIBUTE}="modal"]`

export interface UseShortcutOptions {
  /** Turns the binding off without unmounting, for disabled or busy buttons. */
  enabled?: boolean
}

let warnUnscoped = false
const warned = new Set<string>()

/**
 * Development help: warn once per shortcut when a button's shortcut has no scope around it, so
 * it would never fire. Apps turn this on in development builds.
 */
export function configureShortcuts(options: { warnUnscoped?: boolean }) {
  warnUnscoped = options.warnUnscoped ?? warnUnscoped
}

/** Nothing has focus: the key goes to the page itself. */
function isPageTarget(target: EventTarget | null, document: Document): boolean {
  return target === null || target === document || target === document.body || target === document.documentElement
}

/**
 * Binds a shortcut such as `mod+enter` to the surface around `ref`: the nearest element with
 * `data-shortcut-scope`. Dialogs, alert dialogs, sheets and cards are scopes already; any other
 * panel, bar or form opts in with `ShortcutScope`.
 *
 * - The key works only while focus is inside that surface, so ⌘↵ in an approval card and ⌘↵ in
 *   the Keep / Rewind bar never collide.
 * - Shortcuts never bind page-wide implicitly: a button with no scope around it gets no key.
 *   A page opts in by wrapping its content in `<ShortcutScope page>`, which also takes keys
 *   while nothing has focus.
 * - An open dialog keeps the keys of everything behind it.
 */
export function useShortcut(
  ref: React.RefObject<HTMLElement | null>,
  shortcut: string | undefined,
  onTrigger: (event: KeyboardEvent) => void,
  { enabled = true }: UseShortcutOptions = {},
) {
  const handler = React.useRef(onTrigger)
  React.useEffect(() => {
    handler.current = onTrigger
  })

  React.useEffect(() => {
    if (!shortcut || !enabled) return
    const element = ref.current
    if (!element) return

    const scope = element.closest<HTMLElement>(`[${SHORTCUT_SCOPE_ATTRIBUTE}]`)
    if (!scope) {
      if (warnUnscoped && !warned.has(shortcut)) {
        warned.add(shortcut)
        console.warn(
          `Otterflo UI: the shortcut "${shortcut}" has no ShortcutScope around its button, so it never fires. ` +
            "Wrap the page or surface in <ShortcutScope> (docs/design.md, Keyboard shortcuts on buttons).",
          element,
        )
      }
      return
    }

    const parsed = parseShortcut(shortcut)
    const platform = detectPlatform()
    const ownModal = scope.closest(MODAL_SCOPE)
    const document = element.ownerDocument
    const isPage = scope.getAttribute(SHORTCUT_SCOPE_ATTRIBUTE) === "page"

    function onKeyDown(event: Event) {
      if (!(event instanceof KeyboardEvent)) return
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      if (!matchesShortcut(event, parsed, platform)) return
      const target = event.target instanceof Element ? event.target : null
      // A dialog or sheet keeps the keys of everything behind it.
      const targetModal = target?.closest(MODAL_SCOPE) ?? null
      if (targetModal !== ownModal) return
      if (isEditableTarget(target) && !worksWhileTyping(parsed)) return
      const current = ref.current
      if (!current || !current.isConnected) return
      if (current.matches(':disabled, [aria-disabled="true"], [data-disabled]')) return
      event.preventDefault()
      event.stopPropagation()
      handler.current(event)
    }

    // A page scope also answers keys pressed while nothing has focus.
    function onPageKeyDown(event: Event) {
      if (!isPageTarget(event.target, document)) return
      if (document.querySelector(`${MODAL_SCOPE}[data-open]`)) return
      onKeyDown(event)
    }

    scope.addEventListener("keydown", onKeyDown)
    if (isPage) document.addEventListener("keydown", onPageKeyDown)
    return () => {
      scope.removeEventListener("keydown", onKeyDown)
      if (isPage) document.removeEventListener("keydown", onPageKeyDown)
    }
  }, [ref, shortcut, enabled])
}
