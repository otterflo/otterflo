"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { SHORTCUT_SCOPE_ATTRIBUTE } from "@otterflo/ui/hooks/use-shortcut"
import { detectPlatform, formatShortcut, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts"

const KbdPlatformContext = React.createContext<ShortcutPlatform | null>(null)

let detectedPlatform: ShortcutPlatform | undefined

/** Shows key chips for another platform, for example Windows chips in the dev gallery. */
function KbdPlatformProvider({ platform, children }: { platform: ShortcutPlatform; children?: React.ReactNode }) {
  return <KbdPlatformContext.Provider value={platform}>{children}</KbdPlatformContext.Provider>
}

/** `mac` shows symbols (`⌘↵`), `other` shows names (`Ctrl ↵`). */
function useKbdPlatform(): ShortcutPlatform {
  const forced = React.useContext(KbdPlatformContext)
  return forced ?? (detectedPlatform ??= detectPlatform())
}

/*
 * Key chips, Inter 11px medium (docs/design.md, "Keyboard shortcuts on buttons").
 * - outline: on its own, in search fields and tooltips. 18px, gray with a 1px line.
 * - quiet: inside outline, secondary, ghost and soft destructive buttons.
 * - inverse: inside filled buttons and on people's own colors: the button's text color, at 18%.
 */
const kbdVariants = cva(
  "pointer-events-none inline-flex w-fit shrink-0 items-center justify-center font-sans text-2xs font-medium whitespace-nowrap select-none",
  {
    variants: {
      variant: {
        outline:
          "border border-border bg-muted text-muted-foreground in-data-[slot=tooltip-content]:border-0 in-data-[slot=tooltip-content]:bg-background/14 in-data-[slot=tooltip-content]:text-background/85",
        quiet: "bg-kbd text-kbd-foreground",
        inverse: "bg-current/18",
      },
      size: {
        default: "h-[18px] min-w-[18px] rounded-sm px-[5px]",
        /** In 28px buttons. */
        sm: "h-4 rounded-[4px] px-1",
        /** In 24px buttons. */
        xs: "h-3.5 rounded-[4px] px-1",
      },
    },
    defaultVariants: {
      variant: "outline",
      size: "default",
    },
  }
)

/**
 * A key chip. Pass `keys` (`mod+k`) to show the platform's label, or the label as children.
 */
function Kbd({
  className,
  variant = "outline",
  size = "default",
  keys,
  children,
  render,
  ...props
}: useRender.ComponentProps<"kbd"> &
  VariantProps<typeof kbdVariants> & {
    /** A shortcut such as `mod+enter`, shown as `⌘↵` on Mac and `Ctrl ↵` elsewhere. */
    keys?: string
  }) {
  const platform = useKbdPlatform()
  return useRender({
    defaultTagName: "kbd",
    props: mergeProps<"kbd">(
      {
        className: cn(kbdVariants({ variant, size }), className),
        children: keys ? formatShortcut(keys, platform) : children,
      },
      props
    ),
    render,
    state: {
      slot: "kbd",
      variant,
    },
  })
}

/** Separate chips for each key, such as `⌘` `K`. */
function KbdGroup({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="kbd-group"
      className={cn("inline-flex items-center gap-1.5", className)}
      {...props}
    />
  )
}

/**
 * A surface (panel, bar, form, card) whose buttons' shortcuts work only while focus is inside
 * it. It takes focus on click, so clicking anywhere in it makes its shortcuts active.
 * Dialogs, alert dialogs, sheets and cards are scopes already.
 *
 * Shortcuts never bind page-wide implicitly: a button's `shortcut` works only inside a scope.
 * A page opts in by wrapping its main content in `<ShortcutScope page>`, which also answers keys
 * pressed while nothing has focus (right after the page loads, for example). Use one page scope
 * per page.
 */
function ShortcutScope({
  className,
  render,
  tabIndex = -1,
  page = false,
  ...props
}: useRender.ComponentProps<"div"> & {
  /** The page's main content: also takes keys while nothing has focus. */
  page?: boolean
}) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn("outline-none", className),
        tabIndex,
        [SHORTCUT_SCOPE_ATTRIBUTE]: page ? "page" : "",
      } as React.ComponentProps<"div">,
      props
    ),
    render,
    state: {
      slot: "shortcut-scope",
    },
  })
}

export { Kbd, KbdGroup, KbdPlatformProvider, ShortcutScope, kbdVariants, useKbdPlatform }
