"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"

import { AgentTile } from "@otterflo/ui/components/agent-tile"
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar"
import { Badge } from "@otterflo/ui/components/badge"
import { Spinner } from "@otterflo/ui/components/spinner"
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons"
import { initials, type TaskAssignee, type TaskPriority, type TaskStatus } from "@otterflo/ui/lib/tasks"

/** The assignee at the right of a card or row: an avatar for a person, a wand tile for an agent. */
function TaskAssigneeMark({
  assignee,
  avatarUrl,
  className,
}: {
  assignee?: TaskAssignee | null
  avatarUrl?: string
  className?: string
}) {
  if (!assignee) return null
  if (assignee.type === "agent") {
    return <AgentTile size="sm" label={assignee.name} className={className} />
  }
  return (
    <Avatar size="xs" className={className} aria-label={assignee.name}>
      {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
      <AvatarFallback>{initials(assignee.name, 1)}</AvatarFallback>
    </Avatar>
  )
}

/** A running agent, as the tasks API reports it (`running`), with its time already formatted. */
interface TaskCardRun {
  agentName: string
  /** The person the run acts for. */
  startedFor: string
  /** How long it has run, such as `4m`. */
  elapsed?: string
}

/** Waiting for a person to keep or rewind the agent's work. */
interface TaskCardReview {
  /** Who reviews, such as `Priya`. */
  reviewer: string
  /** What changed, such as `3 files`. */
  changes?: string
}

type TaskCardProps = useRender.ComponentProps<"div"> & {
  title: string
  /** The readable ID, such as `MKT-12`. */
  taskId: string
  status?: TaskStatus
  /** Cards show only urgent; other priorities stay off the card. */
  priority?: TaskPriority
  /** Already formatted, such as `Dec 4`. */
  due?: string | null
  labels?: readonly string[]
  assignee?: TaskAssignee | null
  avatarUrl?: string
  /** An agent working on it: the orange strip with the spinner and "<agent> for <person>". */
  running?: TaskCardRun | null
  /** In review: the indigo strip with who reviews and what changed. */
  review?: TaskCardReview | null
}

/*
 * Task card (Paper board 07): radius 12, a 10% ink line, no shadow. Title first, then the ID
 * and date. The column carries the status, so cards don't repeat it. A running agent adds an
 * orange strip; a task waiting for review adds an indigo one. Done titles step back.
 */
function TaskCard({
  className,
  title,
  taskId,
  status,
  priority,
  due,
  labels = [],
  assignee,
  avatarUrl,
  running,
  review,
  render,
  ...props
}: TaskCardProps) {
  const strip = running ? "running" : review ? "review" : null
  const meta = [taskId, due].filter(Boolean).join(" · ")
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          "group/task-card flex flex-col overflow-hidden rounded-xl border border-foreground/10 bg-card text-left text-card-foreground outline-none focus-visible:border-border-focus",
          className
        ),
        children: (
          <>
            <div className={cn("flex flex-col gap-1 px-3 pt-2.5", strip ? "pb-2.5" : "pb-3")}>
              <div className="flex items-start gap-2">
                <div
                  className={cn(
                    "min-w-0 flex-1 text-sm font-medium",
                    status === "done" ? "text-muted-foreground" : "text-foreground"
                  )}
                >
                  {title}
                </div>
                <div className="flex h-[18px] w-5 shrink-0 items-center justify-center">
                  <TaskAssigneeMark assignee={assignee} avatarUrl={avatarUrl} />
                </div>
              </div>
              <div className="flex min-h-[18px] flex-wrap items-center gap-1.5">
                {priority === "urgent" ? <TaskPriorityIcon priority="urgent" label className="size-3.5" /> : null}
                <span className="text-xs whitespace-nowrap text-muted-foreground">{meta}</span>
                {labels.map((label) => (
                  <Badge key={label} variant="outline">
                    {label}
                  </Badge>
                ))}
              </div>
            </div>
            {running ? (
              <div className="flex h-7 items-center gap-1.5 bg-agent-tint px-3 text-xs text-agent-foreground">
                <Spinner className="size-3" />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {running.agentName} for {running.startedFor}
                </span>
                {running.elapsed ? <span className="shrink-0">{running.elapsed}</span> : null}
              </div>
            ) : review ? (
              <div className="flex h-7 items-center gap-1.5 bg-tint px-3 text-xs text-tint-foreground">
                <TaskStatusIcon status="in_review" className="size-3" />
                <span className="min-w-0 flex-1 truncate font-medium">{review.reviewer} to review</span>
                {review.changes ? <span className="shrink-0">{review.changes}</span> : null}
              </div>
            ) : null}
          </>
        ),
      },
      props
    ),
    render,
    state: {
      slot: "task-card",
      status,
      running: Boolean(running),
    },
  })
}

export { TaskAssigneeMark, TaskCard }
export type { TaskCardProps, TaskCardReview, TaskCardRun }
