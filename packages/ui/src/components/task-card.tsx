"use client"

import type * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Tick02Icon } from "@hugeicons/core-free-icons"

import { AgentAvatar } from "@otterflo/ui/components/agent-avatar"
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar"
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { pointedRing } from "@otterflo/ui/components/pointed"
import { Tag, type TagTone } from "@otterflo/ui/components/tag"
import { TaskPriorityIcon } from "@otterflo/ui/components/task-icons"
import { WorkingDots } from "@otterflo/ui/components/working-dots"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { initials, type TaskAssignee } from "@otterflo/ui/lib/tasks"
import { thingName } from "@otterflo/ui/lib/thing-name"

/** Whoever has a task, in a table's cell: a person's picture or an agent's mark. */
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
    return <AgentAvatar agent={assignee} size={20} label={assignee.name} className={className} />
  }
  return (
    <Avatar size="xs" className={className} aria-label={assignee.name}>
      {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
      <AvatarFallback>{initials(assignee.name, 1)}</AvatarFallback>
    </Avatar>
  )
}

/** On a card or a row that is picked with others, in its face's place. Its ground is gray too. */
function PickedMark() {
  return (
    <span role="img" aria-label="Selected" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} className="size-3" aria-hidden />
    </span>
  )
}

/** When something is due, in words. `today` stands out a little, `late` is red. */
type TaskDue = { text: string; tone: "today" | "late" | "plain" }

const DUE_TONES: Record<TaskDue["tone"], string> = { today: "text-foreground", late: "text-destructive", plain: "" }

type TaskCardProps = Omit<useRender.ComponentProps<"a">, "title" | "children"> & {
  title: string
  /** The task's own icon, before the title. */
  icon?: PartIcon
  /** An agent is at work on it now, not waiting for anyone. */
  working?: boolean
  urgent?: boolean
  /** The one thing to know about it: "Waiting for you", "Riley reviews". `title` says it whole. */
  tag?: { tone: TagTone; text: string; title?: string } | null
  /** What it looks like so far: small pictures, 72 high, beside each other. */
  picture?: React.ReactNode
  /** Who it is with, in one short name, or null for no one. */
  who: { face: React.ReactNode; name: string } | null
  due?: TaskDue | null
  /** At the right: the icon of the team folder or the project it is in. */
  place?: PartIcon
  /** Finished: the title steps back. */
  done?: boolean
  /** Picked with others. */
  selected?: boolean
  /** The ring round the task you asked about. */
  pointed?: boolean
  /** The rest of it, for the tooltip: its ID, priority and labels, whole names. */
  tip?: string
}

/**
 * A task on a board: its title, what it waits for, who has it and when it is due. Everything else is in
 * the tooltip and on the task's page. The column says its status. It is one link with `render`, so nothing
 * in it can be pressed by itself: "Ask about this" lies beside it, in the box around the two.
 */
function TaskCard({
  title,
  icon,
  working = false,
  urgent = false,
  tag,
  picture,
  who,
  due,
  place,
  done = false,
  selected = false,
  pointed = false,
  tip,
  className,
  render,
  ...props
}: TaskCardProps) {
  return useRender({
    defaultTagName: "div",
    render,
    props: mergeProps<"a">(
      {
        title: tip,
        className: cn(
          "flex min-w-0 flex-col gap-2 rounded-xl border border-line-raised bg-card px-3 pt-3 pb-[11px] text-left text-card-foreground outline-none hover:border-border-focus focus-visible:border-border-focus focus-visible:bg-accent",
          // It stays a card, so its gray is the one of what is raised. The page's own is hardly lighter than a card in dark.
          selected && "[--card:var(--selected)] focus-visible:bg-card focus-visible:[--card:var(--selected-hover)]",
          pointed && pointedRing,
          className
        ),
        // Without a tooltip of its own it says what is cut.
        onPointerEnter: tip ? undefined : showCutText,
        children: (
          <>
            <span className="flex min-w-0 items-start gap-2">
              {icon ? <IconSlot icon={icon} size={14} className="mt-[3px]" /> : null}
              <span {...CUT} className={cn("line-clamp-2 min-w-0 flex-1 text-sm font-medium wrap-anywhere", done ? "text-muted-foreground" : "text-foreground")}>
                {thingName(title)}
              </span>
              {working ? (
                <span className="flex h-5 shrink-0 items-center">
                  <WorkingDots />
                </span>
              ) : null}
            </span>
            {tag ? (
              <span className="flex min-w-0">
                <Tag tone={tag.tone} title={tag.title} className="max-w-full min-w-0 shrink [&>span]:min-w-0 [&>span]:truncate">
                  {tag.text}
                </Tag>
              </span>
            ) : null}
            {picture}
            <span className="flex min-h-5 min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
              {/* In the face's place, so a card keeps its size as it is picked. */}
              {selected ? <PickedMark /> : null}
              {who ? (
                <>
                  {selected ? null : who.face}
                  <span {...CUT} className="min-w-0 truncate">
                    {who.name}
                  </span>
                </>
              ) : (
                <span className="shrink-0">No one</span>
              )}
              {due ? (
                <>
                  <span aria-hidden className="shrink-0">
                    ·
                  </span>
                  <span className="sr-only">{due.tone === "late" ? ", " : ", due "}</span>
                  <span className={cn("shrink-0 whitespace-nowrap", DUE_TONES[due.tone])}>{due.text}</span>
                </>
              ) : null}
              <span className="flex-1" />
              {urgent ? <TaskPriorityIcon priority="urgent" label className="size-3.5" /> : null}
              {place ? <IconSlot icon={place} size={14} /> : null}
            </span>
          </>
        ),
      },
      props
    ),
    state: { slot: "task-card", working, selected, pointed },
  })
}

export { DUE_TONES, PickedMark, TaskAssigneeMark, TaskCard }
export type { TaskCardProps, TaskDue }
