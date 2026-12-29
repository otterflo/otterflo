"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Search01Icon } from "@hugeicons/core-free-icons"

import { backTo, KeepOpener } from "@otterflo/ui/components/dialog"
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd"
import { composing } from "@otterflo/ui/lib/composing"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { usePortalContainer } from "@otterflo/ui/lib/portal-container"
import { formatShortcut, matchesShortcut, parseShortcut, type ParsedShortcut } from "@otterflo/ui/lib/shortcuts"
import { WINDOW_VEIL } from "@otterflo/ui/lib/window-look"

/*
 * The command palette: ⌘K finds things by their name first, then by what is in them, and can hand the
 * words to an agent. In its window (`CommandDialog`) it is 640 wide: a 56px row for the field, rows of 36
 * with the match in semibold, and a 40px foot of key hints. The same parts in a popover, a list to pick
 * from under a field, are small: a 40px row for the field and rows of 32.
 *
 * The palette only draws and steers: the app filters and orders the items. ↑ and ↓ move, ↵ picks the
 * highlighted row, and a row with `shortcut` (⇧↵ for the Ask row) answers its key anywhere in the palette.
 * The large size (up to 1000×720) is for search: an answer above the rows, a preview beside them. Both
 * sizes start at the same height, so the field stays where it is while someone types.
 */

/** In the window, not in a popover: the larger rows. */
const InWindowContext = React.createContext(false)

export interface CommandSelectEvent {
  altKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
}

interface CommandItemEntry {
  onSelect: (event: CommandSelectEvent) => void
  shortcut: ParsedShortcut | null
}

interface CommandContextValue {
  listId: string
  activeValue: string | null
  setActiveValue: (value: string | null) => void
  register: (value: string, entry: CommandItemEntry) => () => void
  itemId: (value: string) => string
}

const CommandContext = React.createContext<CommandContextValue | null>(null)

function useCommand(): CommandContextValue {
  const context = React.useContext(CommandContext)
  if (!context) throw new Error("Command parts must be used inside <Command>.")
  return context
}

const ITEM_SELECTOR = '[data-slot="command-item"]:not([data-disabled])'

/** The row highlighted until the person moves the highlight: the first that isn't passive, else the first. None while more is `waiting` to come. */
function firstHighlight(rows: ReadonlyArray<{ value: string; passive?: boolean }>, waiting = false): string | null {
  if (waiting) return null
  return (rows.find((row) => !row.passive) ?? rows[0])?.value ?? null
}

const rowsOf = (items: HTMLElement[]) => items.map((item) => ({ value: item.dataset.value ?? "", passive: "passive" in item.dataset }))

type CommandKey = "next" | "previous" | "first" | "last" | "pick"

/**
 * What a key does to the rows. Keys pressed in the search field (or on the palette itself) move
 * the highlight and pick; Home and End only outside a field. Anything else in the palette (a chip,
 * a menu, a follow-up field) keeps its keys.
 */
function commandKey(key: string, from: "field" | "palette" | "elsewhere"): CommandKey | null {
  if (from === "elsewhere") return null
  switch (key) {
    case "ArrowDown":
      return "next"
    case "ArrowUp":
      return "previous"
    case "Home":
      return from === "palette" ? "first" : null
    case "End":
      return from === "palette" ? "last" : null
    case "Enter":
      return "pick"
    default:
      return null
  }
}

/** The row after a move: ↑ and ↓ go round the ends; from no row, ↓ is the first and ↑ the last. */
function moveHighlight(index: number, step: Exclude<CommandKey, "pick">, count: number): number {
  if (count === 0) return -1
  if (step === "first") return 0
  if (step === "last") return count - 1
  if (index === -1) return step === "next" ? 0 : count - 1
  return (index + (step === "next" ? 1 : -1) + count) % count
}

/** The palette in a dialog. Esc closes it. */
function CommandDialog({
  open,
  onOpenChange,
  title = "Command palette",
  size = "default",
  className,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** For screen readers. */
  title?: string
  /** `default`: 640 wide, as tall as its rows. `large`: up to 1000×720, for an answer or a preview. */
  size?: "default" | "large"
  className?: string
  children?: React.ReactNode
}) {
  const container = usePortalContainer()
  const opener = React.useRef<Element | null>(null)
  const openedOn = React.useRef("")
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={container}>
        <DialogPrimitive.Backdrop data-slot="command-overlay" className={WINDOW_VEIL} />
        <DialogPrimitive.Popup
          data-slot="command-dialog"
          data-shortcut-scope="modal"
          data-size={size}
          // Closed, the keyboard goes back to where it was, and what is typed next goes there too. When a
          // row led to another page, it is that page's.
          finalFocus={() => (window.location.href === openedOn.current ? backTo(opener.current) : false)}
          className={cn(
            "fixed top-(--command-top) left-1/2 z-50 flex w-full max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col overflow-clip rounded-[16px] bg-popover text-sm text-popover-foreground shadow-dialog duration-100 outline-none [--command-top:min(112px,14dvh)] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            size === "large"
              ? "h-[min(720px,calc(100dvh-var(--command-top)-1.5rem))] sm:max-w-[min(1000px,calc(100%-4rem))]"
              : "max-h-[min(640px,calc(100dvh-var(--command-top)-1.5rem))] sm:max-w-[640px]",
            className
          )}
        >
          <KeepOpener opener={opener} openedOn={openedOn} />
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          <InWindowContext value>{children}</InWindowContext>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/**
 * The palette's body: holds the highlighted row and the keys. Change `resetKey` (the query) to
 * move the highlight back to the first row (the first that isn't `passive`). ↑ ↓ and ↵ come from
 * the search field; other fields and buttons in the palette keep their keys.
 */
function Command({
  className,
  resetKey,
  waiting = false,
  onActiveChange,
  children,
  onKeyDown,
  ...props
}: React.ComponentProps<"div"> & {
  resetKey?: unknown
  /** What was asked for hasn't come yet: no row is highlighted until someone moves to one, so ↵ picks nothing by itself. */
  waiting?: boolean
  /** The highlighted row's `value`, whenever it changes. */
  onActiveChange?: (value: string | null) => void
}) {
  const listId = React.useId()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const entries = React.useRef(new Map<string, CommandItemEntry>())
  const [activeValue, setActiveValue] = React.useState<string | null>(null)
  // The person moved the highlight (keys or pointer) since the query changed.
  const moved = React.useRef(false)
  const choose = React.useCallback((value: string | null) => {
    moved.current = true
    setActiveValue(value)
  }, [])

  const items = React.useCallback(
    () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []),
    []
  )

  // Whenever the query changes, the first row is highlighted again.
  React.useLayoutEffect(() => {
    moved.current = false
  }, [resetKey])

  // Until the person moves it, the highlight stays on the first row as rows come (results that
  // answer late); after, it stays where they put it, or goes back to the first when that row goes.
  React.useLayoutEffect(() => {
    if (moved.current && activeValue !== null && entries.current.has(activeValue)) return
    const first = firstHighlight(rowsOf(items()), waiting)
    if (first !== activeValue) setActiveValue(first)
  })

  React.useEffect(() => {
    if (activeValue === null) return
    const element = items().find((item) => item.dataset.value === activeValue)
    element?.scrollIntoView({ block: "nearest" })
  }, [activeValue, items])

  const onActiveChangeRef = React.useRef(onActiveChange)
  React.useEffect(() => {
    onActiveChangeRef.current = onActiveChange
  })
  React.useEffect(() => {
    onActiveChangeRef.current?.(activeValue)
  }, [activeValue])

  const register = React.useCallback((value: string, entry: CommandItemEntry) => {
    entries.current.set(value, entry)
    return () => {
      if (entries.current.get(value) === entry) entries.current.delete(value)
    }
  }, [])

  const context = React.useMemo<CommandContextValue>(
    () => ({
      listId,
      activeValue,
      setActiveValue: choose,
      register,
      itemId: (value) => `${listId}-item-${value.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
    }),
    [listId, activeValue, register, choose]
  )

  function move(step: Exclude<CommandKey, "pick">) {
    const list = items()
    if (list.length === 0) return
    const index = list.findIndex((item) => item.dataset.value === activeValue)
    choose(list[moveHighlight(index, step, list.length)]?.dataset.value ?? null)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(event)
    if (event.defaultPrevented || composing(event.nativeEvent)) return
    const modifiers: CommandSelectEvent = {
      altKey: event.altKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
    }
    // A row with its own key (⇧↵ for the Ask row) answers it from anywhere in the palette.
    for (const [, entry] of entries.current) {
      if (entry.shortcut && matchesShortcut(event.nativeEvent, entry.shortcut)) {
        event.preventDefault()
        entry.onSelect(modifiers)
        return
      }
    }
    const target = event.target as HTMLElement
    const from = target === event.currentTarget ? "palette" : target.dataset.slot === "command-input" ? "field" : "elsewhere"
    const action = commandKey(event.key, from)
    if (action === null) return
    if (action !== "pick") {
      event.preventDefault()
      move(action)
      return
    }
    if (activeValue === null) return
    const entry = entries.current.get(activeValue)
    if (!entry) return
    event.preventDefault()
    entry.onSelect(modifiers)
  }

  return (
    <CommandContext.Provider value={context}>
      <div
        ref={rootRef}
        data-slot="command"
        className={cn("flex min-h-0 flex-1 flex-col", className)}
        onKeyDown={handleKeyDown}
        {...props}
      >
        {children}
      </div>
    </CommandContext.Provider>
  )
}

/** The row with the field: a magnifier, what is typed and the Esc chip. The line under it goes when `CommandFilters` follow: theirs is the one. */
function CommandInput({ className, ...props }: React.ComponentProps<"input">) {
  const { listId, activeValue, itemId } = useCommand()
  const inWindow = React.useContext(InWindowContext)
  return (
    <div
      data-slot="command-input-row"
      className={cn(
        "flex shrink-0 items-center border-b border-border has-[+[data-slot=command-filters]]:border-b-0",
        inWindow ? "h-14 gap-3 px-[18px]" : "h-10 gap-2.5 pr-3 pl-3.5"
      )}
    >
      <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} aria-hidden className={cn("shrink-0 text-muted-foreground", inWindow ? "size-[18px]" : "size-4")} />
      <input
        data-slot="command-input"
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeValue !== null ? itemId(activeValue) : undefined}
        autoComplete="off"
        spellCheck={false}
        className={cn(
          "h-full min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
          inWindow ? "text-[17px] leading-6" : "text-sm",
          className
        )}
        {...props}
      />
      <Kbd variant="quiet" size="sm" aria-hidden className={cn(inWindow && "h-5 rounded-sm px-1.5")}>
        Esc
      </Kbd>
    </div>
  )
}

/** What narrows the list, in a row under the field: 28px choices, the most used first. */
function CommandFilters({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="toolbar"
      data-slot="command-filters"
      className={cn("flex h-10 shrink-0 items-center gap-0.5 border-b border-border px-2.5 pb-2", className)}
      {...props}
    />
  )
}

function CommandList({ className, ...props }: React.ComponentProps<"div">) {
  const { listId } = useCommand()
  const inWindow = React.useContext(InWindowContext)
  return (
    <div
      id={listId}
      role="listbox"
      data-slot="command-list"
      // The rows go by the list's own width: beside a preview it is narrow in a wide window. `relative` keeps the
      // words only screen readers hear in the list: they'd make the window itself taller, and it would scroll.
      className={cn("relative min-h-0 flex-1 overflow-y-auto overscroll-contain", inWindow ? "@container/command px-2 pt-2 pb-2.5" : "p-1.5", className)}
      {...props}
    />
  )
}

function CommandGroup({
  className,
  heading,
  children,
  ...props
}: React.ComponentProps<"div"> & { heading?: React.ReactNode }) {
  const headingId = React.useId()
  const inWindow = React.useContext(InWindowContext)
  return (
    <div
      role="group"
      aria-labelledby={heading ? headingId : undefined}
      data-slot="command-group"
      className={cn("flex flex-col", className)}
      {...props}
    >
      {heading ? (
        <div
          id={headingId}
          data-slot="command-group-heading"
          className={cn(
            "font-medium text-muted-foreground",
            inWindow
              ? "px-3 pt-2.5 pb-1 text-[12px] leading-4 [[data-slot=command-group]:first-child>&]:pt-1"
              : "px-2 pt-2.5 pb-1 text-xs [[data-slot=command-group]:first-child>&]:pt-1.5"
          )}
        >
          {heading}
        </div>
      ) : null}
      {children}
    </div>
  )
}

function CommandItem({
  className,
  value,
  onSelect,
  icon,
  tags,
  place,
  time,
  meta,
  description,
  hint,
  shortcut,
  tall = false,
  passive = false,
  disabled = false,
  title,
  children,
  onPointerEnter,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  /** Unique within the palette. */
  value: string
  onSelect: (event: CommandSelectEvent) => void
  /** A 16px icon, 18 in a `tall` row. */
  icon?: React.ReactNode
  /** How it stands, right after its name: `Tag`s of the size `row`. */
  tags?: React.ReactNode
  /** The folder it is in, at the right. In a narrow list it is only its icon. */
  place?: { icon?: PartIcon; name: string }
  /** When it last changed, or `WorkingDots`. A row with a `place` keeps the room for one, so the places stand under each other. */
  time?: React.ReactNode
  /** Gray words at the right: "Personal", what a key does. */
  meta?: React.ReactNode
  /** A second line in gray, under the name: where a search matched. */
  description?: React.ReactNode
  /** A key that does the same outside the palette, such as `c`. Only shown: in the palette it types. */
  hint?: string
  /** A key that picks this row from anywhere in the palette, such as `shift+enter`. Shown before `meta`, which gives way in a very narrow list. */
  shortcut?: string
  /** A row that stands by itself over the groups, a step higher: the Ask row. */
  tall?: boolean
  /** Never highlighted on its own when the rows change: ↑ reaches it (the Ask row above the results). */
  passive?: boolean
  disabled?: boolean
  /** In its tooltip, in place of what is cut: all of its name and where it is. */
  title?: string
}) {
  const { activeValue, setActiveValue, register, itemId } = useCommand()
  const inWindow = React.useContext(InWindowContext)
  const platform = useKbdPlatform()
  const onSelectRef = React.useRef(onSelect)
  React.useEffect(() => {
    onSelectRef.current = onSelect
  })

  React.useLayoutEffect(() => {
    if (disabled) return
    return register(value, {
      onSelect: (event) => onSelectRef.current(event),
      shortcut: shortcut ? parseShortcut(shortcut) : null,
    })
  }, [value, shortcut, disabled, register])

  const active = activeValue === value
  const key = shortcut ?? hint
  return (
    <div
      id={itemId(value)}
      role="option"
      aria-selected={active}
      aria-disabled={disabled || undefined}
      data-slot="command-item"
      data-value={value}
      data-active={active ? "" : undefined}
      data-disabled={disabled ? "" : undefined}
      data-passive={passive ? "" : undefined}
      data-description={description ? "" : undefined}
      title={title}
      onPointerEnter={(event) => {
        onPointerEnter?.(event)
        if (title === undefined) showCutText(event)
      }}
      onMouseMove={() => {
        if (!disabled && !active) setActiveValue(value)
      }}
      onClick={(event) => {
        if (disabled) return
        onSelect({ altKey: event.altKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey })
      }}
      className={cn(
        "flex shrink-0 cursor-default items-center gap-2.5 text-sm text-foreground select-none data-disabled:opacity-50 data-description:h-auto data-description:items-start data-description:py-1.5 [&_svg:not([class*='size-'])]:size-4 [&>[data-slot=command-item-icon]_svg:not([class*='text-'])]:text-muted-foreground data-active:[&>[data-slot=command-item-icon]_svg:not([class*='text-'])]:text-foreground",
        inWindow ? "rounded-[9px] px-3 data-active:bg-selected-row" : "rounded-md pr-2.5 pl-2 data-active:bg-accent",
        inWindow ? (tall ? "h-10" : "h-9") : "h-8",
        className
      )}
      {...props}
    >
      {icon ? (
        <span data-slot="command-item-icon" className={cn("flex h-5 shrink-0 items-center justify-center", tall ? "w-[18px]" : "w-4")}>
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span {...CUT} className={cn("min-w-0 truncate leading-5", !tags && "flex-1")}>
            {children}
          </span>
          {tags}
        </span>
        {description ? (
          <span data-slot="command-item-description" className="truncate text-xs leading-4 text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
      {place?.name ? (
        <span
          data-slot="command-item-place"
          className="flex h-5 max-w-[45%] min-w-0 shrink-0 items-center gap-1.5 text-xs text-muted-foreground @max-[500px]/command:max-w-none"
        >
          <IconSlot icon={place.icon} size={14} />
          <span {...CUT} className="min-w-0 truncate @max-[500px]/command:sr-only">
            {place.name}
          </span>
        </span>
      ) : null}
      {key ? (
        <CommandHint keys={formatShortcut(key, platform)}>{meta ? <span className="@max-[420px]/command:sr-only">{meta}</span> : null}</CommandHint>
      ) : meta ? (
        <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{meta}</span>
      ) : null}
      {time !== undefined || place ? (
        <span data-slot="command-item-time" className="min-w-[58px] shrink-0 text-right text-[12px] leading-5 whitespace-nowrap text-muted-foreground">
          {time}
        </span>
      ) : null}
    </div>
  )
}

function CommandSeparator({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div role="separator" data-slot="command-separator" className={cn("-mx-1.5 my-1.5 h-px shrink-0 bg-border", className)} {...props} />
  )
}

function CommandEmpty({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="command-empty" className={cn("px-2 py-6 text-center text-sm text-muted-foreground", className)} {...props} />
  )
}

/** The foot, 40px, with the key hints. */
function CommandFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="command-footer"
      className={cn("flex h-10 shrink-0 items-center gap-[18px] border-t border-border px-[18px]", className)}
      {...props}
    />
  )
}

/** Signs stand apart, so that ⇧ and ↵ read as two keys. Names such as "Shift ↵" have their space, and "⌘K" is one word. */
const keysApart = (keys: string) => (/[\p{L}\p{N} ]/u.test(keys) ? keys : [...keys].join(" "))

/** One key hint: a chip and what it does. */
function CommandHint({ keys, children }: { keys: string; children?: React.ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[12px] leading-4 whitespace-nowrap text-muted-foreground">
      <Kbd variant="quiet" className="rounded-[5px] font-normal">
        {keysApart(keys)}
      </Kbd>
      {children}
    </span>
  )
}

/** Text with the matched parts in semibold. `ranges` are [start, end) pairs, sorted. */
function CommandHighlight({ text, ranges }: { text: string; ranges: ReadonlyArray<readonly [number, number]> }) {
  if (ranges.length === 0) return <>{text}</>
  const parts: React.ReactNode[] = []
  let at = 0
  ranges.forEach(([start, end], index) => {
    if (start > at) parts.push(text.slice(at, start))
    parts.push(
      <span key={index} className="font-semibold">
        {text.slice(start, end)}
      </span>
    )
    at = end
  })
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

export {
  commandKey,
  firstHighlight,
  moveHighlight,
  Command,
  CommandDialog,
  CommandEmpty,
  CommandFilters,
  CommandFooter,
  CommandGroup,
  CommandHighlight,
  CommandHint,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
}
