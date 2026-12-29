import type * as React from "react"
import { cn } from "cn"

/**
 * A soft gray panel on a page, with no line round it, for what belongs together: a routine's schedule, a
 * plugin's rules. A thing you act on is a `Card`.
 */
function SoftPanel({
  title,
  as: Heading = "h3",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title?: React.ReactNode
  /** The title's level: `h2` right under the page's own name, `h3` in a part of the page that has one. */
  as?: "h2" | "h3"
}) {
  return (
    <section data-slot="soft-panel" className={cn("flex flex-col gap-3.5 rounded-xl bg-muted px-[22px] py-5 text-sm", className)} {...props}>
      {title ? <Heading className="font-semibold text-foreground">{title}</Heading> : null}
      {children}
    </section>
  )
}

export { SoftPanel }
