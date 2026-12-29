"use client"

import * as React from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { useShortcut } from "@otterflo/ui/hooks/use-shortcut"
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd"
import { Spinner } from "@otterflo/ui/components/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip"
import { ButtonSizeContext } from "@otterflo/ui/lib/control-size"
import { ariaKeyShortcut, formatShortcut } from "@otterflo/ui/lib/shortcuts"

/*
 * Buttons. 36 (`page`) for a page's own actions and at the end of a window, which gives it to them, 28
 * is the default, 24 in dense rows, 32 only on sign-in and onboarding. A page has one filled button, in
 * semibold; the others are white with an edge, gray or plain. No focus rings: keyboard focus looks like
 * hover. Filled buttons go one shade darker (lighter in dark mode), outline buttons darken their border.
 */
const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center border border-transparent font-medium whitespace-nowrap transition-colors outline-none select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:not-data-loading:opacity-50 data-loading:opacity-80 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:bg-primary-hover aria-expanded:bg-primary-hover",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary-hover focus-visible:border-border-focus focus-visible:bg-secondary-hover aria-expanded:bg-secondary-hover",
        outline:
          "border-line-raised bg-field text-foreground hover:bg-accent focus-visible:border-border-focus active:bg-secondary-hover aria-expanded:bg-secondary-hover",
        ghost:
          "text-foreground hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent aria-pressed:bg-selected aria-pressed:text-foreground aria-pressed:hover:bg-selected-hover aria-pressed:focus-visible:bg-selected-hover",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:bg-destructive/20 aria-expanded:bg-destructive/20 dark:bg-destructive/8 dark:hover:bg-destructive/16 dark:focus-visible:bg-destructive/16 dark:aria-expanded:bg-destructive/16",
        link: "text-link decoration-1 underline-offset-4 hover:underline focus-visible:underline aria-expanded:underline",
      },
      size: {
        /** 28px: 13px medium, 12px side padding, radius 8, 14px icons. */
        default: "h-7 gap-[7px] rounded-md px-3 text-xs has-data-[slot=kbd]:pr-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        /** 36px, for a page's own actions and the buttons of a window: 14px medium, 16px side padding, radius 9, 14px icons. */
        page: "h-9 gap-[7px] rounded-[9px] px-4 text-sm has-data-[slot=kbd]:pr-2.5 [&_svg:not([class*='size-'])]:size-3.5",
        /** 24px: 13px medium, 8px side padding, radius 6, 14px icons. */
        sm: "h-6 gap-1 rounded-sm px-2 text-xs has-data-[icon=inline-start]:pl-1.5 has-data-[icon=inline-end]:pr-1.5 has-data-[slot=kbd]:gap-1.5 has-data-[slot=kbd]:pr-[5px] [&_svg:not([class*='size-'])]:size-3.5",
        /** 32px, sign-in and onboarding only: 14px medium, 12px side padding, radius 10. */
        lg: "h-8 gap-[7px] rounded-lg px-3 text-sm has-data-[slot=kbd]:pr-2 [&_svg:not([class*='size-'])]:size-4",
        /** Square 28 with a 16px icon, for the buttons in a header's row. Always give it a tooltip. By touch it takes 40 high. */
        icon: "size-7 rounded-md pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-1.5 [&_svg:not([class*='size-'])]:size-4",
        /** Square 24 with a 14px icon. */
        "icon-sm": "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3.5",
        /** Square 32 with an 18px icon. */
        "icon-lg": "size-8 rounded-lg pointer-coarse:after:absolute pointer-coarse:after:-inset-1 [&_svg:not([class*='size-'])]:size-4.5",
      },
    },
    compoundVariants: [
      // Icon-only ghost buttons (headers and toolbars): muted gray icons that turn ink
      // when hovered, focused, open or pressed (a toggle that is on, such as History).
      {
        variant: "ghost",
        size: ["icon", "icon-sm", "icon-lg"],
        className:
          "text-muted-foreground hover:text-foreground focus-visible:text-foreground aria-expanded:text-foreground aria-pressed:text-foreground",
      },
      // A link's trailing chevron sits 4px from the label.
      {
        variant: "link",
        size: ["default", "page", "lg"],
        className: "has-data-[icon=inline-end]:gap-1",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type ButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    /**
     * A shortcut such as `mod+enter`, `escape`, `mod+backspace`, `alt+mod+enter` or `mod+.`.
     * It clicks the button while focus is inside the button's surface: the dialog, sheet, card
     * or `ShortcutScope` around it. With no scope around it the key does nothing; a page opts
     * in with `<ShortcutScope page>`. The key shows in a tooltip on hover (none for `escape`,
     * which everyone knows); `showShortcut` draws it as a chip after the label instead.
     */
    shortcut?: string
    /**
     * Draw the shortcut as a key chip after the label (`⌘↵` on Mac, `Ctrl ↵` elsewhere). Only a
     * few strategic places do: ⌘K's bar, New task's C, and Allow in
     * approvals. Everywhere else the key waits in the tooltip, menus and the shortcuts sheet.
     */
    showShortcut?: boolean
    /** Busy: a spinner replaces the leading icon and clicks are ignored. */
    loading?: boolean
  }

function Button({
  className,
  variant = "default",
  size: own,
  shortcut,
  showShortcut = false,
  loading = false,
  disabled,
  focusableWhenDisabled,
  children,
  ref,
  ...props
}: ButtonProps) {
  const inherited = React.useContext(ButtonSizeContext)
  const size = own ?? inherited ?? "default"
  const innerRef = React.useRef<HTMLButtonElement | null>(null)
  const setRef = React.useCallback(
    (node: HTMLButtonElement | null) => {
      innerRef.current = node
      if (typeof ref === "function") ref(node)
      else if (ref) (ref as React.RefObject<HTMLButtonElement | null>).current = node
    },
    [ref]
  )

  useShortcut(innerRef, shortcut, () => innerRef.current?.click(), {
    enabled: !disabled && !loading,
  })

  const platform = useKbdPlatform()
  const isIcon = size === "icon" || size === "icon-sm" || size === "icon-lg"
  const showChip = Boolean(shortcut) && showShortcut && !isIcon
  // The key in a tooltip, after a pause, for a labeled button that doesn't draw its chip.
  const hasHint = Boolean(shortcut) && !showChip && !isIcon && shortcut !== "escape"

  const button = (
    <ButtonPrimitive
      ref={setRef}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-loading={loading ? "" : undefined}
      aria-busy={loading || undefined}
      aria-keyshortcuts={shortcut ? ariaKeyShortcut(shortcut, platform) : undefined}
      disabled={disabled || loading}
      focusableWhenDisabled={loading || focusableWhenDisabled}
      className={cn(
        buttonVariants({ variant, size }),
        loading && "[&>[data-icon=inline-start]:not([data-slot=spinner])]:hidden",
        className
      )}
      {...props}
    >
      {loading ? <Spinner variant="current" data-icon="inline-start" aria-hidden className={size === "lg" || isIcon ? undefined : "size-3.5"} /> : null}
      {children}
      {showChip ? (
        <Kbd
          aria-hidden
          variant={variant === "default" ? "inverse" : "quiet"}
          size={size === "sm" ? "xs" : "sm"}
        >
          {formatShortcut(shortcut as string, platform)}
        </Kbd>
      ) : null}
    </ButtonPrimitive>
  )
  if (!hasHint) return button
  // Always in its tooltip: outside it, it would be a new button, without the keyboard, each time it loads.
  return (
    <Tooltip disabled={disabled || loading}>
      <TooltipTrigger delay={500} render={button} />
      <TooltipContent>
        <Kbd>{formatShortcut(shortcut as string, platform)}</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

export { Button, buttonVariants }
export type { ButtonProps }
