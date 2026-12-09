"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Search01Icon } from "@hugeicons/core-free-icons"

import { Kbd } from "@otterflo/ui/components/kbd"
import { usePortalContainer } from "@otterflo/ui/lib/portal-container"
import { matchesShortcut, parseShortcut, type ParsedShortcut } from "@otterflo/ui/lib/shortcuts"

/*
 * Command palette (Paper board 04, Command palette): ⌘K searches file names first, then chats;
 * the last row can hand the query to an agent. 560 wide, radius 12. A 40px search row with Esc,
 * 32px rows at radius 8 with the match in semibold, and a 32px footer of key hints.
 *
 * The palette only draws and steers: the app filters and orders the items. ↑ and ↓ move, ↵ picks
 * the highlighted row, and a row with `shortcut` (⇧↵ for "Ask: …") answers its key anywhere in the
 * palette. The large size (up to 1000×720) is for search: an answer above the rows, a preview
 * beside them.
 */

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

/** The row highlighted until the person moves the highlight: the first that isn't passive, else the first. */
function firstHighlight(rows: ReadonlyArray<{ value: string; passive?: boolean }>): string | null {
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
  /** `default`: 560 wide, as tall as its rows. `large`: up to 1000×720, for an answer or a preview. */
  size?: "default" | "large"
  className?: string
  children?: React.ReactNode
}) {
  const container = usePortalContainer()
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={container}>
        <DialogPrimitive.Backdrop
          data-slot="command-overlay"
          className="fixed inset-0 isolate z-50 bg-scrim duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        />
        <DialogPrimitive.Popup
          data-slot="command-dialog"
          data-shortcut-scope="modal"
          data-size={size}
          className={cn(
            "fixed left-1/2 z-50 flex w-full max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-popover text-sm text-popover-foreground shadow-dialog duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            size === "large"
              ? "top-[max(1rem,calc((100vh-min(720px,88vh))/2))] h-[min(720px,88vh)] sm:max-w-[min(1000px,calc(100%-4rem))]"
              : "top-[16vh] max-h-[min(560px,72vh)] sm:max-w-[560px]",
            className
          )}
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {children}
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
  onActiveChange,
  children,
  onKeyDown,
  ...props
}: React.ComponentProps<"div"> & {
  resetKey?: unknown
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

  // Highlight the first row whenever the query changes.
  React.useLayoutEffect(() => {
    moved.current = false
    setActiveValue(firstHighlight(rowsOf(items())))
  }, [resetKey, items])

  // Until the person moves it, the highlight stays on the first row as rows come (results that
  // answer late); after, it stays where they put it, or goes back to the first when that row goes.
  React.useLayoutEffect(() => {
    if (moved.current && activeValue !== null && entries.current.has(activeValue)) return
    const first = firstHighlight(rowsOf(items()))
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
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    const modifiers: CommandSelectEvent = {
      altKey: event.altKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
    }
    // Rows with their own key ("Ask: …", ⇧↵) answer it from anywhere in the palette.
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

/** The 40px search row: icon, field and the Esc chip. */
function CommandInput({ className, ...props }: React.ComponentProps<"input">) {
  const { listId, activeValue, itemId } = useCommand()
  return (
    <div
      data-slot="command-input-row"
      className="flex h-10 shrink-0 items-center gap-2.5 border-b border-border pr-3 pl-3.5"
    >
      <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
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
          "h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground",
          className
        )}
        {...props}
      />
      <Kbd variant="quiet" size="sm" aria-hidden>
        Esc
      </Kbd>
    </div>
  )
}

function CommandList({ className, ...props }: React.ComponentProps<"div">) {
  const { listId } = useCommand()
  return (
    <div
      id={listId}
      role="listbox"
      data-slot="command-list"
      className={cn("min-h-0 flex-1 overflow-y-auto p-1.5", className)}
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
          className="px-2 pt-2.5 pb-1 text-xs font-medium text-muted-foreground [[data-slot=command-group]:first-child>&]:pt-1.5"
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
  meta,
  description,
  shortcut,
  passive = false,
  disabled = false,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "onSelect"> & {
  /** Unique within the palette. */
  value: string
  onSelect: (event: CommandSelectEvent) => void
  /** A 16px icon. */
  icon?: React.ReactNode
  /** Gray text at the right: a folder, "Channel", or a key hint. */
  meta?: React.ReactNode
  /** A second line in gray, under the label: where a search matched. */
  description?: React.ReactNode
  /** A key that picks this row from anywhere in the palette, such as `mod+enter`. Shown at the right. */
  shortcut?: string
  /** Never highlighted on its own when the rows change: ↑ reaches it (the Ask row above the results). */
  passive?: boolean
  disabled?: boolean
}) {
  const { activeValue, setActiveValue, register, itemId } = useCommand()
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
      onMouseMove={() => {
        if (!disabled && !active) setActiveValue(value)
      }}
      onClick={(event) => {
        if (disabled) return
        onSelect({ altKey: event.altKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey })
      }}
      className={cn(
        "flex h-8 shrink-0 cursor-default items-center gap-2.5 rounded-md pr-2.5 pl-2 text-sm text-foreground select-none data-active:bg-accent data-disabled:opacity-50 data-description:h-auto data-description:items-start data-description:py-1.5 [&_svg:not([class*='size-'])]:size-4 [&>[data-slot=command-item-icon]_svg:not([class*='text-'])]:text-muted-foreground data-active:[&>[data-slot=command-item-icon]_svg:not([class*='text-'])]:text-foreground",
        className
      )}
      {...props}
    >
      {icon ? (
        <span data-slot="command-item-icon" className="flex h-5 w-4 shrink-0 items-center justify-center">
          {icon}
        </span>
      ) : null}
      {description ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate leading-5">{children}</span>
          <span data-slot="command-item-description" className="truncate text-xs leading-4 text-muted-foreground">
            {description}
          </span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">{children}</span>
      )}
      {meta ? <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{meta}</span> : null}
      {shortcut ? <CommandShortcut keys={shortcut} /> : null}
    </div>
  )
}

/** A key hint at the right of a row, in plain 12px gray. */
function CommandShortcut({ keys, className }: { keys: string; className?: string }) {
  return (
    <Kbd keys={keys} className={cn("h-auto min-w-0 border-0 bg-transparent px-0 text-xs font-normal text-muted-foreground", className)} />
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

/** The 32px footer with key hints. */
function CommandFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="command-footer"
      className={cn("flex h-8 shrink-0 items-center gap-4 border-t border-border px-3.5", className)}
      {...props}
    />
  )
}

/** One key hint: a chip and what it does. */
function CommandHint({ keys, children }: { keys: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Kbd variant="quiet" size="sm" className="min-w-4">
        {keys}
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
  CommandFooter,
  CommandGroup,
  CommandHighlight,
  CommandHint,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
}
