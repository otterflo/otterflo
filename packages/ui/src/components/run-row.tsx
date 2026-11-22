"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { AlertCircleIcon, Tick02Icon } from "@hugeicons/core-free-icons"

import { AgentTile } from "@otterflo/ui/components/agent-tile"
import { Spinner } from "@otterflo/ui/components/spinner"
import type { RunStatus } from "@otterflo/ui/lib/tasks"

/*
 * Run rows (Paper board 07, "Agent run"): one agent on one task, named with whose access it
 * works, in activity and My tasks. 36 high with hairlines between. Orange while the agent
 * works or waits, a green check when it finished, grey when someone stopped it.
 */

const runStatusLabels: Record<RunStatus, string> = {
  queued: "Queued",
  running: "Running",
  waiting_approval: "Waiting for approval",
  finished: "Finished",
  failed: "Failed",
  stopped: "Stopped",
}

/** The 12px mark before a run's activity line. */
function RunStatusIcon({ status, className }: { status: RunStatus; className?: string }) {
  switch (status) {
    case "running":
      return <Spinner className={cn("size-3", className)} aria-label={runStatusLabels.running} />
    case "waiting_approval":
      return (
        <span role="img" aria-label={runStatusLabels.waiting_approval} className={cn("flex size-3 shrink-0 items-center justify-center", className)}>
          <span className="size-1.5 rounded-full bg-agent" />
        </span>
      )
    case "finished":
      return (
        <HugeiconsIcon
          icon={Tick02Icon}
          strokeWidth={2.5}
          role="img"
          aria-label={runStatusLabels.finished}
          className={cn("size-3 shrink-0 text-success", className)}
        />
      )
    case "stopped":
      return (
        <svg viewBox="0 0 24 24" role="img" aria-label={runStatusLabels.stopped} className={cn("size-3 shrink-0", className)}>
          <rect x="6" y="6" width="12" height="12" rx="3" fill="var(--muted-foreground)" />
        </svg>
      )
    case "failed":
      return (
        <HugeiconsIcon
          icon={AlertCircleIcon}
          strokeWidth={2}
          role="img"
          aria-label={runStatusLabels.failed}
          className={cn("size-3 shrink-0 text-destructive", className)}
        />
      )
    case "queued":
      return (
        <svg viewBox="0 0 16 16" fill="none" role="img" aria-label={runStatusLabels.queued} className={cn("size-3 shrink-0", className)}>
          <circle cx="8" cy="8" r="6" stroke="var(--border-focus)" strokeWidth="1.5" strokeDasharray="2.2 2" />
        </svg>
      )
  }
}

/** The frame around run rows: radius 12 with a 1px line. */
function RunList({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="list"
      data-slot="run-list"
      className={cn("flex flex-col overflow-hidden rounded-xl border border-border", className)}
      {...props}
    />
  )
}

type RunRowProps = useRender.ComponentProps<"div"> & {
  /** The agent's name, such as `Claude Code`. */
  agentName: string
  /** The person whose access it works with. */
  startedFor: string
  status: RunStatus
  /** What it is doing or did: "Writing the reminder email", "Finished · 3 files changed". */
  activity: React.ReactNode
  /** At the right, already formatted: "4 min", "Paused", "6 min · $0.74". */
  meta?: React.ReactNode
}

function RunRow({
  className,
  agentName,
  startedFor,
  status,
  activity,
  meta,
  render,
  ...props
}: RunRowProps) {
  const ended = status === "stopped"
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        role: "listitem",
        className: cn(
          "group/run-row flex h-9 shrink-0 items-center gap-2 border-b border-border pr-3 pl-2.5 text-sm transition-colors outline-none last:border-b-0 hover:bg-accent focus-visible:bg-accent",
          className
        ),
        children: (
          <>
            <AgentTile size="sm" variant={ended ? "muted" : "default"} />
            <span className="w-40 shrink-0 truncate text-muted-foreground">
              <span className="font-semibold text-foreground">{agentName}</span> for {startedFor}
            </span>
            <RunStatusIcon status={status} />
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                status === "running" && "text-agent-foreground",
                status === "waiting_approval" && "font-medium text-agent-foreground",
                status === "finished" && "text-foreground",
                status === "failed" && "text-destructive",
                (status === "stopped" || status === "queued") && "text-muted-foreground"
              )}
            >
              {activity}
            </span>
            {meta ? <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">{meta}</span> : null}
          </>
        ),
      },
      props
    ),
    render,
    state: {
      slot: "run-row",
      status,
    },
  })
}

export { RunList, RunRow, RunStatusIcon, runStatusLabels }
