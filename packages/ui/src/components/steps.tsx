import type * as React from "react"
import { cn } from "cn"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { WorkingDots } from "@otterflo/ui/components/working-dots"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { QUIET_LINKS, TALL_LINKS } from "@otterflo/ui/lib/quiet-links"

type Step = {
  icon?: PartIcon
  /** What it did: "Edited exports-email". A link in it works. */
  text: React.ReactNode
  /** More about it, smaller: "88 of 212", "Couldn't reach the server". */
  note?: React.ReactNode
  /** `Tag size="row"`s, or the web app's `ChangeTags size="row"`. Never cut. */
  tags?: React.ReactNode
  /** `running`: what the agent does right now. `failed`: a cross instead of the icon. */
  state?: "running" | "failed"
}

/**
 * What an agent did, one line each, 22 high, with a line at their left that holds them together. When
 * there is no room the note goes first, then the text is cut. `more` is a last line, such as a bare link
 * "See every step".
 */
function Steps({ items, more, className, ...props }: Omit<React.ComponentProps<"ol">, "children"> & { items: readonly Step[]; more?: React.ReactNode }) {
  return (
    <ol role="list" data-slot="steps" className={cn("flex min-w-0 flex-col border-l-2 border-border pl-3 text-left text-[12px] leading-4 text-muted-foreground", QUIET_LINKS, className)} {...props}>
      {items.map(({ icon, text, note, tags, state }, index) => (
        <li key={index} data-state={state} aria-current={state === "running" ? "step" : undefined} onPointerEnter={showCutText} className="flex min-h-[22px] min-w-0 items-center gap-1.5">
          {state === "running" ? (
            <WorkingDots label="" />
          ) : state === "failed" ? (
            <IconSlot icon={Cancel01Icon} size={14} className="text-destructive" />
          ) : icon ? (
            <IconSlot icon={icon} size={14} />
          ) : null}
          <span {...CUT} className={cn("min-w-0 truncate", state === "running" && "text-foreground")}>
            {text}
          </span>
          {state === "failed" ? <span className="sr-only">Failed</span> : null}
          {note ? (
            <span {...CUT} className="min-w-0 flex-1 truncate text-2xs">
              {note}
            </span>
          ) : null}
          {tags}
        </li>
      ))}
      {more ? <li className={cn("flex min-h-[22px] min-w-0 items-center", TALL_LINKS)}>{more}</li> : null}
    </ol>
  )
}

export { Steps }
export type { Step }
