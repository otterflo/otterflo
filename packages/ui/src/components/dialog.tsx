"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { Button } from "@otterflo/ui/components/button"
import { ButtonSizeContext } from "@otterflo/ui/lib/control-size"
import { usePortalContainer } from "@otterflo/ui/lib/portal-container"
import { WINDOW, WINDOW_FOOT, WINDOW_LINE, WINDOW_TITLE, WINDOW_VEIL } from "@otterflo/ui/lib/window-look"

/*
 * A window over the app, 440 wide unless it says more: its title and what it is about, what a person
 * does in it, and at the end its buttons over a thin line, at most one of them filled. Esc closes it. It
 * owns the shortcuts of its buttons while it is open. The look is ../lib/window-look.ts.
 */

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ container, ...props }: DialogPrimitive.Portal.Props) {
  const inherited = usePortalContainer()
  return <DialogPrimitive.Portal data-slot="dialog-portal" container={container ?? inherited} {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(WINDOW_VEIL, className)}
      {...props}
    />
  )
}

/**
 * Remembers what had the keyboard when a window opened. A field with `autoFocus` takes it before the
 * library looks, so it is read while the window is drawn for the first time.
 */
export function KeepOpener({ opener, openedOn }: { opener: React.RefObject<Element | null>; /** The page's address then. */ openedOn?: React.RefObject<string> }) {
  React.useState(() => {
    if (openedOn && typeof window !== "undefined") openedOn.current = window.location.href
    opener.current = typeof document === "undefined" ? null : document.activeElement
  })
  return null
}

/** Where the keyboard goes when a window closes: what had it, or as the library does. */
export const backTo = (opener: Element | null): HTMLElement | true =>
  opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : true

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
}) {
  const opener = React.useRef<Element | null>(null)
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        data-shortcut-scope="modal"
        // Closed, the keyboard goes back to where it was, unless that is gone (a menu's row): then as the library does.
        finalFocus={() => backTo(opener.current)}
        className={cn(WINDOW, "sm:max-w-[440px] has-[>[data-slot=dialog-close]]:*:data-[slot=dialog-header]:pr-9", className)}
        {...props}
      >
        <KeepOpener opener={opener} />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-[21px] right-[18px]"
                size="icon"
              />
            }
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex min-w-0 flex-col gap-1", className)}
      {...props}
    />
  )
}

/** The buttons at the end, 36 high. They stand at the right; `mr-auto` puts one at the left. */
function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <ButtonSizeContext.Provider value="page">
      <div data-slot="dialog-footer" className={cn(WINDOW_FOOT, className)} {...props}>
        <span aria-hidden data-slot="dialog-line" className={WINDOW_LINE} />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close render={<Button variant="outline" shortcut="escape" />}>
            Close
          </DialogPrimitive.Close>
        )}
      </div>
    </ButtonSizeContext.Provider>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(WINDOW_TITLE, className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:text-link *:[a]:underline-offset-4 *:[a]:hover:underline",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
