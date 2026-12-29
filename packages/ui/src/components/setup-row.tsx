"use client"

import type * as React from "react"
import { cn } from "cn"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"

import { IconSlot } from "@otterflo/ui/components/icon-slot"
import { PageRow, type PageRowProps } from "@otterflo/ui/components/page-row"

/** An empty circle, or a full one with a check. */
function Mark({ done }: { done: boolean }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className="size-[18px]">
      {done ? (
        <>
          <circle cx="8" cy="8" r="7" fill="var(--success)" />
          <path d="M5 8.3L7.2 10.4L11 6.2" stroke="var(--background)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <circle cx="8" cy="8" r="6.2" stroke="var(--line-number)" strokeWidth="1.6" />
      )}
    </svg>
  )
}

/** A logo in the row that leads somewhere itself: over the row's own link, with a ground of its own 4px round it. */
const OWN_LINKS =
  "[&_:is(a,button)]:relative [&_:is(a,button)]:z-10 [&_:is(a,button)]:-m-1 [&_:is(a,button)]:flex [&_:is(a,button)]:rounded-md [&_:is(a,button)]:p-1 [&_:is(a,button)]:outline-none [&_:is(a,button):is(:hover,:focus-visible)]:bg-foreground/8"

/**
 * One line of a short list to finish, 46 high: a circle, what to do, and what helps to picture it at the
 * right. It leads to where that is done, also once it is done. Links in `end` work by themselves.
 */
function SetupRow({
  done,
  title,
  end,
  className,
  ...props
}: Omit<PageRowProps, "pointed"> & {
  done: boolean
  /** "Connect the tools you use". It wraps, it is never cut. */
  title: string
  /** 20 to 22 high: the logos of what could be connected, the faces of who is here. */
  end?: React.ReactNode
}) {
  const leads = Boolean(props.render || props.onClick)
  return (
    <PageRow
      data-slot="setup-row"
      data-done={done ? "" : undefined}
      lead={
        <>
          <Mark done={done} />
          <span className="sr-only">{done ? "Done" : "To do"}</span>
        </>
      }
      leadSpeaks
      title={title}
      titleClassName={cn("overflow-visible py-[3px] whitespace-normal wrap-anywhere", done && "text-muted-foreground")}
      side={end ? <div className={cn("flex items-center gap-2", OWN_LINKS)}>{end}</div> : null}
      end={leads ? <IconSlot icon={ArrowRight01Icon} size={14} className="text-muted-foreground" /> : null}
      className={cn("min-h-[46px] border-b border-line-subtle pr-1.5 last:border-b-transparent pointer-coarse:min-h-[46px]", className)}
      {...props}
    />
  )
}

export { SetupRow }
