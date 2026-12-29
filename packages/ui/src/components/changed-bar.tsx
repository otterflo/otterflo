import type * as React from "react"
import { cn } from "cn"

/**
 * The bar beside what changed last on a page. It is as tall as the thing it stands beside, in a row with
 * it, or wherever `className` puts it (`absolute -left-4 inset-y-0`). `label` says who and when.
 */
function ChangedBar({ label, className, ...props }: Omit<React.ComponentProps<"span">, "children"> & { label: string }) {
  return (
    <span role="img" aria-label={label} title={label} data-slot="changed-bar" className={cn("block w-[3px] shrink-0 self-stretch rounded-[2px] bg-primary", className)} {...props} />
  )
}

export { ChangedBar }
