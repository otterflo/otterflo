"use client"

import type * as React from "react"
import { cn } from "cn"
import { AiChat02Icon } from "@hugeicons/core-free-icons"

import { IconSlot } from "@otterflo/ui/components/icon-slot"

/**
 * On the thing itself, so that its `AskButton` shows while the pointer or the keyboard is on it. Where one
 * such thing lies in another, only the button of the inner one shows (its rule is written out: Tailwind's own
 * `has-` would count the thing itself as one in it). On a touch screen it stays hidden, and a tap there is
 * one on the thing.
 */
const askable =
  "askable relative [--ask:0] hover:[--ask:1] has-[:focus-visible]:[--ask:1] has-[.askable:hover]:[--ask:0] [&:has(.askable_:focus-visible)]:[--ask:0] pointer-coarse:not-has-[:focus-visible]:[&_[data-slot=ask-button]]:pointer-events-none"

/**
 * "Ask about this": it points at a thing and puts the cursor in the message box, while a click on the
 * thing itself opens it. In the thing's top right corner, or in its line with `place="line"`:
 *
 * `<div className={cn(askable, "rounded-lg")}><Card /><AskButton onAsk={ask} /></div>`
 *
 * It lies beside the card's own link and over it, so the two don't get in each other's way. A finger can't
 * hover: put the same words into the thing's ··· menu too.
 */
function AskButton({
  onAsk,
  label = "Ask about this",
  place = "corner",
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "children" | "onClick"> & {
  onAsk: () => void
  label?: string
  /** `line`: beside other small buttons, with no ground of its own. */
  place?: "corner" | "line"
}) {
  return (
    <button
      type="button"
      data-slot="ask-button"
      aria-label={label}
      title={label}
      onClick={onAsk}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-(--ask,1) outline-none hover:text-foreground focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50",
        place === "corner"
          ? "absolute top-1.5 right-1.5 z-10 border border-line-raised bg-card hover:bg-accent focus-visible:bg-accent"
          : "relative hover:bg-foreground/8 focus-visible:bg-foreground/8",
        className
      )}
      {...props}
    >
      <IconSlot icon={AiChat02Icon} size={15} />
    </button>
  )
}

export { AskButton, askable }
