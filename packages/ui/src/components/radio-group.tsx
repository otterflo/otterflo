"use client"

import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { cn } from "cn"

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn("grid w-full gap-3", className)}
      {...props}
    />
  )
}

/*
 * Radio: 16px. Empty radios have the darker field line; the chosen one fills with the main color
 * around a 6px dot. Keyboard focus darkens the line or the fill.
 */
function RadioGroupItem({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      className={cn(
        "group/radio-group-item peer relative flex aspect-square size-4 shrink-0 items-center justify-center rounded-full border border-border-focus bg-field transition-colors outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-muted-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-invalid:border-destructive data-checked:border-primary data-checked:bg-primary focus-visible:data-checked:border-primary-hover focus-visible:data-checked:bg-primary-hover",
        className
      )}
      {...props}
    >
      <RadioPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="flex size-4 items-center justify-center"
      >
        <span className="size-1.5 rounded-full bg-primary-foreground" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  )
}

/**
 * A radio drawn as a card, for choices people pick by looking (light or dark): any content inside,
 * an edge that turns the main color when chosen, the hover fill on keyboard focus. Arrow keys move
 * between the cards of a RadioGroup.
 */
function RadioCard({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-card"
      className={cn(
        "flex min-w-0 cursor-default flex-col rounded-lg border border-line-raised bg-background text-left outline-none hover:bg-accent focus-visible:bg-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50 data-checked:border-primary",
        className
      )}
      {...props}
    />
  )
}

/** Shown inside a RadioCard only while it is the chosen one. */
function RadioCardIndicator(props: RadioPrimitive.Indicator.Props) {
  return <RadioPrimitive.Indicator data-slot="radio-card-indicator" {...props} />
}

export { RadioCard, RadioCardIndicator, RadioGroup, RadioGroupItem }
