import type * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { cn } from "cn"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"

/**
 * The gray button that says what is chosen and opens the rest: "Everyone", "This week", "2,000 credits".
 * It is only the button. Give it to what opens:
 * `<DropdownMenuTrigger render={<ChoiceButton icon={UserMultipleIcon}>Everyone</ChoiceButton>} />`.
 */
function ChoiceButton({
  icon,
  variant = "default",
  size = "default",
  className,
  children,
  ...props
}: React.ComponentProps<"button"> & {
  icon?: PartIcon
  /** `ghost` is only quiet words until something points at it: "Newest first" in a header, the folder a message goes to. */
  variant?: "default" | "ghost"
  /** `default` is 28 high, `lg` 32, beside a field of a form. */
  size?: "default" | "lg"
}) {
  const ghost = variant === "ghost"
  return (
    <button
      type="button"
      data-slot="choice-button"
      data-variant={variant}
      data-size={size}
      className={cn(
        "inline-flex max-w-full min-w-0 cursor-default items-center rounded-[7px] text-sm transition-colors outline-none select-none disabled:pointer-events-none disabled:opacity-50",
        ghost
          ? "gap-1.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground"
          : "gap-[7px] bg-chip px-2.5 font-medium text-foreground hover:bg-secondary-hover focus-visible:bg-secondary-hover aria-expanded:bg-secondary-hover",
        size === "lg" ? "min-h-8" : "min-h-7",
        ghost && (size === "lg" ? "px-2" : "px-1.5"),
        className
      )}
      // Merged, since what it opens passes handlers of its own.
      {...mergeProps<"button">({ onPointerEnter: showCutText }, props)}
    >
      {icon ? <IconSlot icon={icon} size={14} className="text-muted-foreground" /> : null}
      <span {...CUT} className="min-w-0 truncate">
        {children}
      </span>
      <IconSlot icon={ArrowDown01Icon} size={12} className="text-muted-foreground" />
    </button>
  )
}

export { ChoiceButton }
