/**
 * Keyboard shortcuts on buttons (docs/design.md, "Keyboard shortcuts on buttons").
 *
 * A shortcut is a string of parts joined by `+`, modifiers first:
 * `mod+enter`, `escape`, `mod+backspace`, `alt+mod+enter`, `mod+.`, `mod+k`, `shift+enter`.
 * `mod` is ⌘ on Mac and Ctrl on Windows and Linux.
 *
 * Mac shows symbols with no plus signs (`⌘↵`); Windows and Linux show `Ctrl ↵`.
 */

export type ShortcutPlatform = "mac" | "other"

export interface ParsedShortcut {
  /** ⌘ on Mac, Ctrl elsewhere. */
  mod: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
  /** Normalized key: `enter`, `escape`, `backspace`, `arrowup`, `f2`, or a lower-case character. */
  key: string
}

const KEY_ALIASES: Record<string, string> = {
  return: "enter",
  esc: "escape",
  del: "delete",
  period: ".",
  dot: ".",
  comma: ",",
  slash: "/",
  plus: "+",
  minus: "-",
  space: "space",
  spacebar: "space",
  " ": "space",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
}

const MODIFIERS = new Set(["mod", "ctrl", "control", "alt", "option", "opt", "shift", "meta", "cmd", "command"])

/** Parses `alt+mod+enter` into its modifiers and key. Unknown parts become the key. */
export function parseShortcut(shortcut: string): ParsedShortcut {
  const parsed: ParsedShortcut = { mod: false, ctrl: false, alt: false, shift: false, meta: false, key: "" }
  const parts = shortcut
    .trim()
    .toLowerCase()
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean)
  for (const part of parts) {
    if (MODIFIERS.has(part)) {
      if (part === "mod") parsed.mod = true
      else if (part === "ctrl" || part === "control") parsed.ctrl = true
      else if (part === "alt" || part === "option" || part === "opt") parsed.alt = true
      else if (part === "shift") parsed.shift = true
      else parsed.meta = true
    } else {
      parsed.key = KEY_ALIASES[part] ?? part
    }
  }
  return parsed
}

/** Mac, iPhone and iPad show symbols; everything else shows names. */
export function detectPlatform(): ShortcutPlatform {
  if (typeof navigator === "undefined") return "mac"
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || ""
  return /mac|iphone|ipad|ipod/i.test(platform) ? "mac" : "other"
}

const MAC_KEYS: Record<string, string> = {
  enter: "↵",
  backspace: "⌫",
  delete: "⌦",
  escape: "Esc",
  tab: "⇥",
  space: "Space",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
}

const OTHER_KEYS: Record<string, string> = {
  enter: "↵",
  backspace: "⌫",
  delete: "Del",
  escape: "Esc",
  tab: "Tab",
  space: "Space",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
}

function keyLabel(key: string, platform: ShortcutPlatform): string {
  const names = platform === "mac" ? MAC_KEYS : OTHER_KEYS
  if (names[key]) return names[key]
  if (/^f\d{1,2}$/.test(key)) return key.toUpperCase()
  return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1)
}

/**
 * The label for a key chip: `⌘↵`, `⌥⌘↵`, `Esc` on Mac; `Ctrl ↵`, `Ctrl Alt ↵`, `Esc` elsewhere.
 * Mac orders modifiers ⌃⌥⇧⌘, as macOS menus do.
 */
export function formatShortcut(shortcut: string | ParsedShortcut, platform: ShortcutPlatform = detectPlatform()): string {
  const parsed = typeof shortcut === "string" ? parseShortcut(shortcut) : shortcut
  const key = keyLabel(parsed.key, platform)
  if (platform === "mac") {
    const mods = [
      parsed.ctrl ? "⌃" : "",
      parsed.alt ? "⌥" : "",
      parsed.shift ? "⇧" : "",
      parsed.mod || parsed.meta ? "⌘" : "",
    ].join("")
    return mods + key
  }
  const mods = [
    parsed.mod || parsed.ctrl ? "Ctrl" : "",
    parsed.alt ? "Alt" : "",
    parsed.shift ? "Shift" : "",
    parsed.meta ? "Meta" : "",
  ].filter(Boolean)
  return [...mods, key].filter(Boolean).join(" ")
}

/** The value for `aria-keyshortcuts`, such as `Meta+Enter` or `Control+Alt+Enter`. */
export function ariaKeyShortcut(shortcut: string | ParsedShortcut, platform: ShortcutPlatform = detectPlatform()): string {
  const parsed = typeof shortcut === "string" ? parseShortcut(shortcut) : shortcut
  const parts: string[] = []
  if (parsed.ctrl || (parsed.mod && platform !== "mac")) parts.push("Control")
  if (parsed.alt) parts.push("Alt")
  if (parsed.shift) parts.push("Shift")
  if (parsed.meta || (parsed.mod && platform === "mac")) parts.push("Meta")
  const named: Record<string, string> = {
    enter: "Enter",
    escape: "Escape",
    backspace: "Backspace",
    delete: "Delete",
    tab: "Tab",
    space: "Space",
    arrowup: "ArrowUp",
    arrowdown: "ArrowDown",
    arrowleft: "ArrowLeft",
    arrowright: "ArrowRight",
    ".": "Period",
  }
  parts.push(named[parsed.key] ?? (parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key))
  return parts.join("+")
}

const CODE_KEYS: Record<string, string> = {
  Enter: "enter",
  NumpadEnter: "enter",
  Escape: "escape",
  Backspace: "backspace",
  Delete: "delete",
  Tab: "tab",
  Space: "space",
  ArrowUp: "arrowup",
  ArrowDown: "arrowdown",
  ArrowLeft: "arrowleft",
  ArrowRight: "arrowright",
  Period: ".",
  NumpadDecimal: ".",
  Comma: ",",
  Slash: "/",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Backslash: "\\",
}

type KeyEventLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">

/** The normalized key of a keyboard event, matching `ParsedShortcut.key`. */
export function eventKey(event: KeyEventLike): string {
  // The typed character wins for plain letters, so ⌘K follows the keyboard layout.
  if (!event.altKey && !event.shiftKey && event.key.length === 1 && event.key !== " ") {
    return event.key.toLowerCase()
  }
  // Alt and Shift change the typed character (⌥K is "˚", ⇧. is ">"), so use the physical key.
  const code = event.code ?? ""
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase()
  if (/^Digit\d$/.test(code)) return code.slice(5)
  if (/^Numpad\d$/.test(code)) return code.slice(6)
  if (/^F\d{1,2}$/.test(code)) return code.toLowerCase()
  if (CODE_KEYS[code]) return CODE_KEYS[code]
  const key = event.key.toLowerCase()
  return KEY_ALIASES[key] ?? key
}

/** True when the event is exactly this shortcut: same key, no extra modifiers. */
export function matchesShortcut(
  event: KeyEventLike,
  shortcut: string | ParsedShortcut,
  platform: ShortcutPlatform = detectPlatform(),
): boolean {
  const parsed = typeof shortcut === "string" ? parseShortcut(shortcut) : shortcut
  if (!parsed.key) return false
  const wantMeta = parsed.meta || (parsed.mod && platform === "mac")
  const wantCtrl = parsed.ctrl || (parsed.mod && platform !== "mac")
  if (event.metaKey !== wantMeta) return false
  if (event.ctrlKey !== wantCtrl) return false
  if (event.altKey !== parsed.alt) return false
  if (event.shiftKey !== parsed.shift) return false
  return eventKey(event) === parsed.key
}

/** Text fields keep plain keys (letters, Backspace) for typing. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false
  const element = target as HTMLElement
  if (element.isContentEditable) return true
  const tag = element.tagName
  if (tag === "TEXTAREA" || tag === "SELECT") return true
  if (tag !== "INPUT") return false
  const type = (element as HTMLInputElement).type
  return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"].includes(type)
}

/** Shortcuts with ⌘, Ctrl or Alt, plus Escape and Enter, still work while typing. */
export function worksWhileTyping(shortcut: ParsedShortcut): boolean {
  return shortcut.mod || shortcut.ctrl || shortcut.meta || shortcut.alt || shortcut.key === "escape" || shortcut.key === "enter"
}

/** A key presses a button only where a finger could: not one that is off, nor one on a page that something else covers (`inert`). */
export function answersKeys(button: Element): boolean {
  return button.isConnected && !button.matches(':disabled, [aria-disabled="true"], [data-disabled]') && !button.closest("[inert]")
}
