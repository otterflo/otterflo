import * as React from "react"
import { cn } from "cn"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { DetailLine, PageTitle } from "@otterflo/ui/components/page-title"

/**
 * What stands under a page's top row. It is the one thing on the page that scrolls, and the
 * `@container/page` that everything in it measures. A page about `one` thing is a column in the middle, 760
 * at most. A `list` fills the width. 48 at the sides, 24 when the page is under 620 wide.
 */
function PageBody({ width = "one", className, children, ...props }: React.ComponentProps<"div"> & { width?: "one" | "list" }) {
  return (
    <div data-slot="page-body" className="@container/page flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto" {...props}>
      <div
        className={cn(
          "mx-auto flex w-full min-w-0 flex-1 flex-col px-12 pt-5 pb-14 @max-[620px]/page:px-6",
          width === "one" && "max-w-[856px]",
          className
        )}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * The top of a page about one thing that has a picture of its own: an app's account, a database, a runner.
 * Its picture (56), its name, one quiet line under it with a fact in each child, and at the right the one
 * thing to pick about it (`<ChoiceButton size="lg">`, a switch). Without room that stands under the words.
 *
 * `<ThingHead picture={<ProviderTile provider="slack" size={56} />} name="Acme Slack" action={<UsedBy />}><span>Connected by you</span></ThingHead>`
 */
function ThingHead({
  id,
  picture,
  name,
  tags,
  action,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "id"> & {
  /** Goes to the name, for `aria-labelledby`. */
  id?: string
  picture: PartIcon
  name: string
  /** How it stands, beside the name: a `Tag`. */
  tags?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div data-slot="thing-head" className={cn("flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3", className)} {...props}>
      <div className="flex min-w-0 flex-[1_1_300px] items-center gap-4">
        <IconSlot icon={picture} size={56} className="shrink-0 self-start" />
        <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <PageTitle id={id} count={tags}>
            {name}
          </PageTitle>
          {children ? <DetailLine className="text-sm">{children}</DetailLine> : null}
        </div>
      </div>
      {action ? <div className="flex max-w-full min-w-0 items-center gap-2">{action}</div> : null}
    </div>
  )
}

export { PageBody, ThingHead }
