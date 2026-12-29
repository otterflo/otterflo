"use client"

import * as React from "react"
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"
import { cn } from "cn"

import { Button } from "@otterflo/ui/components/button"
import { ButtonSizeContext } from "@otterflo/ui/lib/control-size"
import { usePortalContainer } from "@otterflo/ui/lib/portal-container"
import { WINDOW, WINDOW_FOOT, WINDOW_LINE, WINDOW_TITLE, WINDOW_VEIL } from "@otterflo/ui/lib/window-look"

/*
 * A window that asks one question: a dialog with less in it, 400 wide, with an optional 32px icon tile
 * at the left, Cancel (Esc) and one action at the end. `AlertDialogAction` does not close it; close it
 * from state.
 */

function AlertDialog({ ...props }: AlertDialogPrimitive.Root.Props) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
}

function AlertDialogTrigger({ ...props }: AlertDialogPrimitive.Trigger.Props) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  )
}

function AlertDialogPortal({ container, ...props }: AlertDialogPrimitive.Portal.Props) {
  const inherited = usePortalContainer()
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" container={container ?? inherited} {...props} />
  )
}

function AlertDialogOverlay({
  className,
  ...props
}: AlertDialogPrimitive.Backdrop.Props) {
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      className={cn(WINDOW_VEIL, className)}
      {...props}
    />
  )
}

function AlertDialogContent({
  className,
  size = "default",
  ...props
}: AlertDialogPrimitive.Popup.Props & {
  /** `default` is 400 wide; `sm` is 336, its two buttons sharing the width. */
  size?: "default" | "sm"
}) {
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        data-shortcut-scope="modal"
        data-size={size}
        className={cn(WINDOW, "group/alert-dialog-content data-[size=default]:sm:max-w-100 data-[size=sm]:sm:max-w-84", className)}
        {...props}
      />
    </AlertDialogPortal>
  )
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        "grid grid-cols-[minmax(0,1fr)] gap-1 text-left has-data-[slot=alert-dialog-media]:grid-cols-[auto_minmax(0,1fr)] has-data-[slot=alert-dialog-media]:gap-x-3.5",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogFooter({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <ButtonSizeContext.Provider value="page">
      <div
        data-slot="alert-dialog-footer"
        className={cn(WINDOW_FOOT, "group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2", className)}
        {...props}
      >
        <span aria-hidden data-slot="alert-dialog-line" className={WINDOW_LINE} />
        {children}
      </div>
    </ButtonSizeContext.Provider>
  )
}

/** The 32px icon tile beside the question: gray with a 1px line, an 18px icon. */
function AlertDialogMedia({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "row-span-2 inline-flex size-8 items-center justify-center rounded-md border border-border bg-muted text-foreground *:[svg:not([class*='size-'])]:size-4.5",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(WINDOW_TITLE, "group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2", className)}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn(
        "text-sm text-muted-foreground group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2 *:[a]:text-link *:[a]:underline-offset-4 *:[a]:hover:underline",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogAction({
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      data-slot="alert-dialog-action"
      className={cn(className)}
      {...props}
    />
  )
}

/** Cancel, with Esc on its chip. */
function AlertDialogCancel({
  className,
  variant = "outline",
  size,
  shortcut = "escape",
  ...props
}: AlertDialogPrimitive.Close.Props &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size" | "shortcut">) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      className={cn(className)}
      render={<Button variant={variant} size={size} shortcut={shortcut} />}
      {...props}
    />
  )
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
}
