"use client"

import * as React from "react"
import { cn } from "cn"

/** A field label: 13px medium, sentence case. Beside a checkbox, radio or switch it is regular. */
function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-sm font-medium text-foreground select-none has-[[role=checkbox],[role=radio],[role=switch]]:font-normal has-data-disabled:text-foreground/50 group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

export { Label }
