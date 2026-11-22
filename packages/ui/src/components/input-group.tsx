"use client"

import * as React from "react"
import { cn } from "cn"

import { useControlSize, type ControlSize } from "@otterflo/ui/lib/control-size"

/**
 * A field with text or icons around the input (Paper board 01): the search box with its
 * ⌘K chip, or a channel name with a `#` prefix. The border darkens while the input has focus.
 */
function InputGroup({
  className,
  size,
  ...props
}: React.ComponentProps<"div"> & {
  /** `default` is 28px; `lg` is 32px. Inside a `Field` it defaults to `lg`. */
  size?: ControlSize
}) {
  const controlSize = useControlSize(size)
  return (
    <div
      data-slot="input-group"
      data-size={controlSize}
      role="group"
      className={cn(
        "flex w-full min-w-0 items-center gap-1.5 border border-input bg-field px-2.5 text-sm text-foreground transition-colors has-[[data-slot=input-group-control]:focus-visible]:border-border-focus has-[[data-slot=input-group-control][aria-invalid=true]]:border-destructive has-[[data-slot=input-group-control]:disabled]:opacity-50 has-[>[data-align=end]_[data-slot=kbd]]:pr-1.5",
        controlSize === "lg" ? "h-8 rounded-lg" : "h-7 rounded-md",
        className
      )}
      {...props}
    />
  )
}

/** Text or an icon before or after the input, in muted grey. */
function InputGroupAddon({
  className,
  align = "start",
  ...props
}: React.ComponentProps<"div"> & { align?: "start" | "end" }) {
  return (
    <div
      data-slot="input-group-addon"
      data-align={align}
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground select-none [&>svg]:pointer-events-none [&>svg:not([class*='size-'])]:size-4",
        align === "start" && "has-[>svg]:mr-0.5",
        align === "end" && "has-[>svg]:ml-0.5",
        className
      )}
      {...props}
    />
  )
}

/** The input inside an `InputGroup`. It has no border of its own. */
function InputGroupInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      data-slot="input-group-control"
      className={cn(
        "h-full w-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed",
        className
      )}
      {...props}
    />
  )
}

export { InputGroup, InputGroupAddon, InputGroupInput }
