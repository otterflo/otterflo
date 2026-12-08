"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowTurnBackwardIcon,
  ArrowUp01Icon,
} from "@hugeicons/core-free-icons"
import { AgentSparkleIcon } from "@otterflo/ui/lib/agent-sparkle"

import { Button } from "@otterflo/ui/components/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip"

/*
 * Keep / Rewind bar (Paper board 05, Editor marks; W05): floats over the bottom of the editor
 * while an agent's changes wait for review. 32 high, radius 10, 24px buttons inset 4
 * (10 − 4 = 6). The arrows step through the changes, Rewind is ⌘⌫ and Keep is ⌘↵.
 *
 * Its keys act through the shortcut scope around it: put it inside the editor's
 * `ShortcutScope`, so they work while the person is looking at the file.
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
}) {
  const busy = rewinding || keeping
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
      <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-agent text-primary-foreground">
        <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2.25} aria-hidden className="size-3" />
      </span>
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
