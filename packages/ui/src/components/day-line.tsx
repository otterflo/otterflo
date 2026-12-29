import type * as React from "react"
import { cn } from "cn"

/** The day, between two lines, where a conversation or a list goes on from one day to the next: "Today", "Friday". */
function DayLine({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="day-line" className={cn("flex items-center gap-2.5 text-[12px] leading-4 text-muted-foreground", className)} {...props}>
      <span aria-hidden className="h-px flex-1 bg-border" />
      <span className="shrink-0">{children}</span>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  )
}

export { DayLine }
