import * as React from "react"
import { cn } from "cn"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { QUIET_LINKS, TALL_LINKS } from "@otterflo/ui/lib/quiet-links"

/**
 * A page's name, in the page's own text and not in its header. It leads, so it is never cut: a long one
 * takes a second line. `count` is quiet beside it ("11 of 23 tasks"), `actions` go to the right, and under
 * the title when there is no room. An `id` goes to the heading itself.
 */
function PageTitle({
  as: Heading = "h1",
  id,
  icon,
  count,
  actions,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  as?: "h1" | "h2"
  /** In front of the name, 28px: a team's own `ColorIcon`. */
  icon?: PartIcon
  count?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div data-slot="page-title" className={cn("flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2", actions && "min-h-9", className)} {...props}>
      <div className="flex min-w-0 flex-[1_1_auto] flex-wrap items-baseline gap-x-2.5">
        <Heading id={id} dir={icon ? undefined : "auto"} className={cn("min-w-0 text-[26px] leading-8 font-semibold tracking-[-0.02em] wrap-anywhere text-foreground", icon && "flex gap-2.5")}>
          {icon ? (
            <>
              <IconSlot icon={icon} size={28} className="mt-0.5" />
              {/* What stands beside the title keeps to the line of its words, not of the icon. */}
              <span dir="auto" className="min-w-0 self-baseline">
                {children}
              </span>
            </>
          ) : (
            children
          )}
        </Heading>
        {count !== undefined && count !== null ? <span className="shrink-0 text-sm text-muted-foreground">{count}</span> : null}
      </div>
      {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

/**
 * The name of a part of a page. `note` is quiet beside it ("Monday, December 28"), and at the right is a
 * quiet word, a bare link or a small button ("See all"). An `id` goes to the heading itself, for the
 * `aria-labelledby` of its section.
 */
function SectionTitle({
  as: Heading = "h2",
  id,
  note,
  action,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & { as?: "h2" | "h3"; note?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div data-slot="section-title" className={cn("flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-x-3", className)} {...props}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
        <Heading id={id} dir="auto" className="min-w-0 text-md font-semibold wrap-anywhere text-foreground">
          {children}
        </Heading>
        {note ? <span className="text-sm text-muted-foreground">{note}</span> : null}
      </div>
      {action ? <div className={cn("flex shrink-0 items-center gap-2 text-xs text-muted-foreground", QUIET_LINKS, TALL_LINKS)}>{action}</div> : null}
    </div>
  )
}

/** Each element is an item, and so is each run of plain text: `{count} files` is one. */
function itemsOf(children: React.ReactNode): React.ReactNode[] {
  const items: React.ReactNode[] = []
  let text = ""
  const endText = () => {
    if (text.trim()) items.push(text.trim())
    text = ""
  }
  for (const child of React.Children.toArray(children)) {
    if (typeof child === "string" || typeof child === "number") {
      text += child
    } else {
      endText()
      items.push(child)
    }
  }
  endText()
  return items
}

/**
 * The quiet line under a title: whose it is, when it runs, how much. One element for each fact, with a dot
 * between them: `<DetailLine><span>Riley Moore</span><span>{files} files</span></DetailLine>`. A status is
 * a `Tag`, not a fact in this line. A dot belongs to the fact after it and hangs in the room before it, so
 * the one a line would start with lies outside and doesn't show.
 */
function DetailLine({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="detail-line" className={cn("flex min-w-0 flex-wrap items-center gap-x-[15.75px] overflow-x-clip text-xs text-muted-foreground", QUIET_LINKS, className)} {...props}>
      {itemsOf(children).map((item, index) => (
        <span key={index} className="relative flex min-w-0 items-center gap-1.5 wrap-anywhere">
          {index > 0 ? (
            <span aria-hidden className="absolute top-0 -left-[9.75px]">
              ·
            </span>
          ) : null}
          {item}
        </span>
      ))}
    </div>
  )
}

export { DetailLine, PageTitle, SectionTitle }
