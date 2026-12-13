"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowTurnBackwardIcon,
  ArrowUp01Icon,
} from "@hugeicons/core-free-icons"
import { AgentTile } from "@otterflo/ui/components/agent-tile"

import { Button } from "@otterflo/ui/components/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip"

/*
 * Keep / Rewind bar (Paper board 05, Editor marks; W05): floats over the bottom of the editor
 * while an agent's changes wait for review. 32 high, radius 10, 24px buttons inset 4
 * (10 − 4 = 6). The arrows step through the changes, Rewind is ⌘⌫ and Keep is ⌘↵.
 *
 * Its keys act through the shortcut scope around it: put it inside the editor's
 * `ShortcutScope`, so they work while the person is looking at the file.
 *
 * `layout="card"` is the design canvas's bar (First Light, "Design canvas"): 64 high, radius 12,
 * with a hairline; the agent's tile, a sentence saying what changed ("Otterflo updated the
 * headline", in `summary`), then Rewind (ghost) and Keep (filled) at the right. Arrows only when
 * there is more than one change to step through.
 */
function KeepBar({
  className,
  count,
  summary,
  onPrevious,
  onNext,
  onRewind,
  onKeep,
  rewinding = false,
  keeping = false,
  extra,
  layout = "bar",
  agent,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  /** How many changes are waiting: "12 changes". */
  count: number
  /** Replaces "N changes", for example "Restored from version 3". */
  summary?: React.ReactNode
  onPrevious?: () => void
  onNext?: () => void
  onRewind: () => void
  onKeep: () => void
  rewinding?: boolean
  keeping?: boolean
  /** After Keep, past a hairline: "Keep all 4" when the same agent's changes wait in other files. */
  extra?: React.ReactNode
  /** "bar": the small floating bar. "card": the wide bar under the design canvas, with a sentence. */
  layout?: "bar" | "card"
  /** The agent's mark in place of the otter tile: another agent's logo. */
  agent?: React.ReactNode
}) {
  const busy = rewinding || keeping
  if (layout === "card") {
    return (
      <div
        role="toolbar"
        aria-label="Review the agent's changes"
        data-slot="keep-bar"
        data-layout="card"
        className={cn(
          "flex h-16 w-full max-w-[676px] items-center gap-2.5 rounded-xl border border-border bg-popover px-4 text-popover-foreground shadow-[0_2px_8px_#10183209] dark:shadow-popover",
          className
        )}
        {...props}
      >
        {agent ?? <AgentTile />}
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {summary ?? (count === 1 ? "1 change" : `${count} changes`)}
        </span>
        {(onPrevious || onNext) && count > 1 ? (
          <span className="flex shrink-0 items-center">
            <Tooltip>
              <TooltipTrigger
                render={<Button variant="ghost" size="icon" aria-label="Previous change" onClick={onPrevious} disabled={!onPrevious} />}
              >
                <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={1.75} />
              </TooltipTrigger>
              <TooltipContent>Previous change</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Next change" onClick={onNext} disabled={!onNext} />}>
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} />
              </TooltipTrigger>
              <TooltipContent>Next change</TooltipContent>
            </Tooltip>
          </span>
        ) : null}
        <span className="flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" shortcut="mod+backspace" onClick={onRewind} loading={rewinding} disabled={busy && !rewinding}>
            Rewind
          </Button>
          <Button shortcut="mod+enter" onClick={onKeep} loading={keeping} disabled={busy && !keeping}>
            Keep
          </Button>
        </span>
        {extra ? (
          <>
            <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
            {extra}
          </>
        ) : null}
      </div>
    )
  }
  return (
    <div
      role="toolbar"
      aria-label="Review the agent's changes"
      data-slot="keep-bar"
      className={cn(
        "flex h-8 w-fit items-center gap-1.5 rounded-lg bg-popover pr-1 pl-1.5 text-popover-foreground shadow-toast",
        className
      )}
      {...props}
    >
      {agent ?? <AgentTile size="sm" />}
      <span className="pr-0.5 text-sm font-medium whitespace-nowrap tabular-nums">
        {summary ?? (count === 1 ? "1 change" : `${count} changes`)}
      </span>
      {onPrevious || onNext ? (
        <>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label="Previous change" onClick={onPrevious} disabled={!onPrevious} />
              }
            >
              <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>Previous change</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="Next change" onClick={onNext} disabled={!onNext} />}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>Next change</TooltipContent>
          </Tooltip>
        </>
      ) : null}
      <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
      <Button
        variant="ghost"
        size="sm"
        shortcut="mod+backspace"
        onClick={onRewind}
        loading={rewinding}
        disabled={busy && !rewinding}
      >
        <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={2} data-icon="inline-start" className="size-3" />
        Rewind
      </Button>
      <Button size="sm" shortcut="mod+enter" onClick={onKeep} loading={keeping} disabled={busy && !keeping}>
        Keep
      </Button>
      {extra ? (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
          {extra}
        </>
      ) : null}
    </div>
  )
}

export { KeepBar }
