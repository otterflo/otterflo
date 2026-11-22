import * as React from "react"
import { cn } from "cn"

/*
 * Card (Paper board 02): radius 12, a 10% ink line, no shadow. Prefer plain surfaces; use a
 * card only to group a thing you act on. A card is a shortcut scope: its buttons' shortcuts
 * work while focus is inside it.
 */

function Card({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & { size?: "default" | "sm" }) {
  return (
    <div
      data-slot="card"
      data-size={size}
      data-shortcut-scope=""
      className={cn(
        "group/card flex flex-col overflow-hidden rounded-xl border border-foreground/10 bg-card text-sm text-card-foreground outline-none *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
        className
      )}
      {...props}
    />
  )
}

/** Title and description, with an optional action (usually a ghost icon button) at the right. */
function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-x-3 gap-y-0.5 pt-3.5 pr-3 pl-4 last:pb-3.5 has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] group-data-[size=sm]/card:px-3 group-data-[size=sm]/card:pt-2.5 group-data-[size=sm]/card:last:pb-2.5 [.border-b]:pb-3.5",
        className
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn("font-heading text-sm font-semibold text-foreground", className)}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("p-4 group-data-[size=sm]/card:p-3", className)}
      {...props}
    />
  )
}

/** A grey band with a hairline on top, for the last-run line and one action. */
function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "mt-auto flex items-center justify-between gap-3 border-t border-border bg-muted/50 py-2.5 pr-3 pl-4 group-data-[size=sm]/card:px-3 group-data-[size=sm]/card:py-2",
        className
      )}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
