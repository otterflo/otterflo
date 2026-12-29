"use client"

import type * as React from "react"
import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { cn } from "cn"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"

/**
 * Two to four ways to see one thing: Board or List. A radio group, so the arrow keys pick. What is
 * picked is raised, at the same weight, and nothing moves. For the parts of a page with content of
 * their own use `Tabs`. In a `PageHeader` with no room left, items that all have icons drop their words.
 */
function Segmented<Value extends string>({
  label,
  value,
  onChange,
  items,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "onChange" | "children" | "defaultValue"> & {
  /** What is being picked, for screen readers: "View". */
  label: string
  value: Value
  onChange: (value: Value) => void
  items: readonly { value: Value; label: string; icon?: PartIcon; disabled?: boolean }[]
}) {
  const canDropWords = items.every((item) => item.icon)
  return (
    <RadioGroupPrimitive
      data-slot="segmented"
      aria-label={label}
      value={value}
      onValueChange={(next) => onChange(next as Value)}
      className={cn("inline-flex min-h-[30px] w-fit shrink-0 items-center gap-0.5 rounded-md bg-subtle p-[3px]", className)}
      {...props}
    >
      {items.map((item) => (
        <RadioPrimitive.Root
          key={item.value}
          value={item.value}
          disabled={item.disabled}
          data-slot="segmented-item"
          onPointerEnter={showCutText}
          className={cn(
            "flex min-h-6 cursor-default items-center justify-center gap-1.5 rounded-sm px-2.5 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:text-foreground focus-visible:text-foreground aria-disabled:pointer-events-none aria-disabled:opacity-50",
            // What is picked: a white segment, in dark one a step lighter than the track.
            "data-checked:bg-segment data-checked:text-foreground data-checked:shadow-segment data-checked:focus-visible:bg-segment-hover"
          )}
        >
          {item.icon ? <IconSlot icon={item.icon} size={14} /> : null}
          <span {...CUT} className={cn(canDropWords && "in-data-[tight~=views]:sr-only")}>
            {item.label}
          </span>
        </RadioPrimitive.Root>
      ))}
    </RadioGroupPrimitive>
  )
}

export { Segmented }
