"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/*
 * Status bar and status chips (Paper board 05, Runner and sync chips; W04). The bar is 22 high on
 * the sidebar gray with a hairline on top: 12px gray items with 14px icons, 16px apart. The same
 * items become outlined 24px chips in headers and popovers. An agent at work is the halftone sea
 * with its words in ink (`working`); a run that waits for the person keeps its sea, in amber words
 * (`warning`).
 */

function StatusBar({ className, ...props }: React.ComponentProps<"footer">) {
  return (
    <footer
      data-slot="status-bar"
      className={cn(
        "flex h-[22px] shrink-0 items-center justify-between gap-4 border-t border-border bg-sidebar px-3 text-xs text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

function StatusBarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="status-bar-group" className={cn("flex min-w-0 items-center gap-4", className)} {...props} />
}

const statusItemVariants = cva(
  "inline-flex min-w-0 shrink-0 items-center gap-1.5 text-xs whitespace-nowrap [&>svg]:size-3.5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        /** Bare, in the status bar. */
        bar: "",
        /** Outlined 24px chip, in headers and popovers. */
        chip: "h-6 rounded-sm border border-border px-2",
      },
      tone: {
        default: "text-muted-foreground",
        /** Chips name the thing in ink, with a gray icon. */
        strong: "text-foreground [&>svg]:text-muted-foreground",
        /** Agents' names stay in the text color; the sea or the agent's picture carries the color. */
        agent: "text-foreground",
        /** Beside the halftone sea: an agent at work, in ink. */
        working: "text-foreground",
        /** A run waiting for the person: amber words, beside its sea. */
        warning: "text-warning",
        destructive: "text-destructive",
      },
    },
    defaultVariants: {
      variant: "bar",
      tone: "default",
    },
  }
)

/** One status: an icon or dot, then a few words. Pass `render={<button />}` to make it clickable. */
function StatusItem({
  className,
  variant,
  tone,
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof statusItemVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(
          statusItemVariants({ variant, tone }),
          render && "cursor-default rounded-sm outline-none hover:text-foreground focus-visible:text-foreground",
          className
        ),
      },
      props
    ),
    render,
    state: {
      slot: "status-item",
    },
  })
}

/** A 6px dot: green when online, the main color while agents work, yellow when it needs an update, hollow when offline. */
function StatusDot({
  className,
  tone = "success",
  ...props
}: React.ComponentProps<"span"> & { tone?: "success" | "agent" | "warning" | "offline" }) {
  return (
    <span
      aria-hidden
      data-slot="status-dot"
      data-tone={tone}
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        tone === "success" && "bg-success",
        tone === "agent" && "bg-agent",
        tone === "warning" && "bg-warning",
        tone === "offline" && "border-[1.5px] border-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

export { StatusBar, StatusBarGroup, StatusDot, StatusItem, statusItemVariants }
