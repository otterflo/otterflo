"use client"

import * as React from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { useShortcut } from "@otterflo/ui/hooks/use-shortcut"
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd"
import { Spinner } from "@otterflo/ui/components/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip"
import { ariaKeyShortcut, formatShortcut } from "@otterflo/ui/lib/shortcuts"

/*
 * Buttons (Paper board 01). 28 is the default, 24 in dense rows, 32 only on sign-in and
 * onboarding. No focus rings: keyboard focus looks like hover. Filled buttons go one shade
 * darker (lighter in dark mode), outline buttons darken their border.
 */
const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center border border-transparent bg-clip-padding font-medium whitespace-nowrap transition-colors outline-none select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:not-data-loading:opacity-50 data-loading:opacity-80 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary-hover focus-visible:bg-primary-hover aria-expanded:bg-primary-hover",
        secondary:
          "border-border bg-secondary text-secondary-foreground hover:bg-secondary-hover focus-visible:border-border-focus focus-visible:bg-secondary-hover aria-expanded:bg-secondary-hover",
        outline:
          "border-input bg-field text-foreground hover:bg-accent focus-visible:border-border-focus aria-expanded:bg-accent",
        ghost:
          "text-foreground hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent aria-pressed:bg-accent",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:bg-destructive/20 aria-expanded:bg-destructive/20 dark:bg-destructive/8 dark:hover:bg-destructive/16 dark:focus-visible:bg-destructive/16",
        link: "text-link decoration-1 underline-offset-4 hover:underline focus-visible:underline aria-expanded:underline",
      },
      size: {
        /** 28px: 13px medium, 10px side padding, radius 8, 16px icons. */
        default:
          "h-7 gap-1.5 rounded-md px-2.5 text-sm has-data-[icon=inline-start]:pl-2 has-data-[icon=inline-end]:pr-2 has-data-[slot=kbd]:pr-1.5 [&_svg:not([class*='size-'])]:size-4",
        /** 24px: 12px medium, 8px side padding, radius 6, 14px icons. */
        sm: "h-6 gap-1 rounded-sm px-2 text-xs has-data-[icon=inline-start]:pl-1.5 has-data-[icon=inline-end]:pr-1.5 has-data-[slot=kbd]:gap-1.5 has-data-[slot=kbd]:pr-[5px] [&_svg:not([class*='size-'])]:size-3.5",
        /** 32px, sign-in and onboarding only: 13px medium, radius 10. */
        lg: "h-8 gap-1.5 rounded-lg px-2.5 text-sm has-data-[icon=inline-start]:pl-2 has-data-[icon=inline-end]:pr-2 has-data-[slot=kbd]:pr-2 [&_svg:not([class*='size-'])]:size-4",
        /** Square 28 with a 16px icon: every 40px header row's buttons (the founder, 2026-12-13). Always give it a tooltip. */
        icon: "size-7 rounded-md [&_svg:not([class*='size-'])]:size-4",
        /** Square 24 with a 14px icon. */
        "icon-sm": "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-3.5",
        /** Square 32 with an 18px icon. */
        "icon-lg": "size-8 rounded-lg [&_svg:not([class*='size-'])]:size-4.5",
      },
    },
    compoundVariants: [
      // Icon-only ghost buttons (panel toolbars, Paper board 01): muted gray icons that turn ink
      // when hovered, focused, open or pressed (a toggle that is on, such as History).
      {
        variant: "ghost",
        size: ["icon", "icon-sm", "icon-lg"],
        className:
          "text-muted-foreground hover:text-foreground focus-visible:text-foreground aria-expanded:text-foreground aria-pressed:text-foreground",
      },
      // A link's trailing chevron sits 4px from the label, with the usual padding.
      {
        variant: "link",
        size: ["default", "lg"],
        className: "has-data-[icon=inline-end]:gap-1 has-data-[icon=inline-end]:pr-2.5",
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
     * few strategic places do (the founder, 2026-12-03): ⌘K's bar, New task's C, and Allow in
     * approvals. Everywhere else the key waits in the tooltip, menus and the shortcuts sheet.
     */
    showShortcut?: boolean
    /** Busy: a spinner replaces the leading icon and clicks are ignored. */
    loading?: boolean
  }

function Button({
  className,
  variant = "default",
  size = "default",
  shortcut,
  showShortcut = false,
  loading = false,
  disabled,
  focusableWhenDisabled,
  children,
  ref,
  ...props
}: ButtonProps) {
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
  const showHint = Boolean(shortcut) && !showChip && !isIcon && shortcut !== "escape" && !disabled && !loading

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
      {loading ? <Spinner variant="current" data-icon="inline-start" aria-hidden /> : null}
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
  if (!showHint) return button
  return (
    <Tooltip>
      <TooltipTrigger delay={500} render={button} />
      <TooltipContent>
        <Kbd>{formatShortcut(shortcut as string, platform)}</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

export { Button, buttonVariants }
export type { ButtonProps }
