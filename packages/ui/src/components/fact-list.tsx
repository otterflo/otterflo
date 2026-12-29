import type * as React from "react"
import { cn } from "cn"

type Fact = { label: string; value: React.ReactNode }

/**
 * Names and values: what an agent wants to do, what is known of a routine or an account. It fills the
 * width it gets, and under 300 wide each value stands under its name. Values wrap and are never cut, an
 * address without a space too. A row with nothing in it is left out, so a page can list all it might
 * know. A value may be a control, such as a button that opens a menu.
 */
function FactList({ rows, className, ...props }: Omit<React.ComponentProps<"div">, "children"> & { rows: readonly Fact[] }) {
  return (
    <div data-slot="fact-list" className={cn("@container min-w-0", className)} {...props}>
      <dl className="grid grid-cols-[fit-content(160px)_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 text-left text-sm @max-[300px]:grid-cols-1">
        {rows.map(({ label, value }, index) =>
          value === null || value === undefined || value === false || value === "" ? null : (
            <div key={index} className="contents">
              <dt className="min-w-0 wrap-anywhere text-muted-foreground">{label}</dt>
              <dd dir="auto" className="min-w-0 text-left wrap-anywhere whitespace-pre-line text-foreground @max-[300px]:-mt-2">
                {value}
              </dd>
            </div>
          )
        )}
      </dl>
    </div>
  )
}

export { FactList }
export type { Fact }
