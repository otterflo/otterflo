"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import type { IconSvgElement } from "@hugeicons/react"
import { Alert02Icon, Calendar03Icon, Tag01Icon, UserIcon } from "@hugeicons/core-free-icons"

import { AgentTile } from "@otterflo/ui/components/agent-tile"
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar"
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons"
import { TeamSquare } from "@otterflo/ui/components/team-square"
import {
  initials,
  taskPriorityLabels,
  taskStatusLabels,
  type TaskAssignee,
  type TaskPriority,
  type TaskStatus,
} from "@otterflo/ui/lib/tasks"

/*
 * Property pills (Paper board 07): 28 high, radius 8, gray with a 1px line, 14px icons. Each
 * one opens a menu, so it is a button: pass `render={<DropdownMenuTrigger />}` or an
 * `onClick`. The 24px size (radius 6, 12px icons) is for compact composers. Empty pills name
 * the property in gray; an overdue date turns yellow with a warning triangle.
 */
const propertyPillVariants = cva(
  "inline-flex w-fit shrink-0 items-center border border-border bg-secondary font-medium whitespace-nowrap text-foreground transition-colors outline-none select-none hover:bg-secondary-hover focus-visible:border-border-focus focus-visible:bg-secondary-hover aria-expanded:bg-secondary-hover data-popup-open:bg-secondary-hover disabled:pointer-events-none disabled:opacity-50 [&_[data-slot=avatar-fallback]]:bg-background [&>svg]:shrink-0",
  {
    variants: {
      tone: {
        default: "",
        /** The property is not set: gray label and icon. */
        empty: "text-muted-foreground [&>svg]:text-muted-foreground",
        /** Overdue. */
        warning: "text-warning [&>svg]:text-warning",
      },
      size: {
        default:
          "h-7 gap-1.5 rounded-md pr-2.5 pl-2 text-sm has-[>[data-slot=agent-tile]]:pl-1.5 has-[>[data-slot=avatar]]:pl-1.5 [&>svg]:size-3.5",
        sm: "h-6 gap-[5px] rounded-sm pr-2 pl-1.5 text-xs [&>svg]:size-3",
      },
    },
    defaultVariants: {
      tone: "default",
      size: "default",
    },
  }
)

type PropertyPillProps = useRender.ComponentProps<"button"> &
  VariantProps<typeof propertyPillVariants> & {
    /** The leading icon, tile or avatar. */
    icon?: React.ReactNode
  }

function PropertyPill({ className, tone, size, icon, render, children, ...props }: PropertyPillProps) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        type: "button",
        className: cn(propertyPillVariants({ tone, size }), className),
        children: (
          <>
            {icon}
            {children}
          </>
        ),
      },
      props
    ),
    render,
    state: {
      slot: "property-pill",
      tone: tone ?? "default",
    },
  })
}

type PillProps = Omit<PropertyPillProps, "icon" | "tone" | "children">

function pillIconSize(size: PropertyPillProps["size"]) {
  return size === "sm" ? "size-3" : "size-3.5"
}

function hugeicon(icon: IconSvgElement, size: PropertyPillProps["size"]) {
  return <HugeiconsIcon icon={icon} strokeWidth={size === "sm" ? 2 : 1.75} aria-hidden />
}

/** Status: the filling square and its name. */
function TaskStatusPill({ status, size, ...props }: PillProps & { status: TaskStatus }) {
  return (
    <PropertyPill size={size} icon={<TaskStatusIcon status={status} className={pillIconSize(size)} />} {...props}>
      {taskStatusLabels[status]}
    </PropertyPill>
  )
}

/** Priority: the flag and its name, or "Priority" in gray when there is none. */
function TaskPriorityPill({ priority, size, ...props }: PillProps & { priority: TaskPriority }) {
  if (priority === "none") {
    return (
      <PropertyPill size={size} tone="empty" icon={<TaskPriorityIcon priority="medium" className={pillIconSize(size)} />} {...props}>
        Priority
      </PropertyPill>
    )
  }
  return (
    <PropertyPill size={size} icon={<TaskPriorityIcon priority={priority} className={pillIconSize(size)} />} {...props}>
      {taskPriorityLabels[priority]}
    </PropertyPill>
  )
}

/** Assignee: a sparkle tile for an agent, an avatar for a person, or "Assignee" in gray. */
function TaskAssigneePill({
  assignee,
  avatarUrl,
  size,
  ...props
}: PillProps & { assignee?: TaskAssignee | null; avatarUrl?: string }) {
  if (!assignee) {
    return (
      <PropertyPill size={size} tone="empty" icon={hugeicon(UserIcon, size)} {...props}>
        Assignee
      </PropertyPill>
    )
  }
  const icon =
    assignee.type === "agent" ? (
      <AgentTile size="xs" className={size === "sm" ? "size-3.5 [&>svg]:size-2" : undefined} />
    ) : (
      <Avatar size="2xs" className={size === "sm" ? "size-3.5" : undefined}>
        {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
        <AvatarFallback>{initials(assignee.name, 1)}</AvatarFallback>
      </Avatar>
    )
  return (
    <PropertyPill size={size} icon={icon} {...props}>
      {assignee.name}
    </PropertyPill>
  )
}

/** Labels, comma-separated, or "Labels" in gray. */
function TaskLabelsPill({ labels, size, ...props }: PillProps & { labels: readonly string[] }) {
  const empty = labels.length === 0
  return (
    <PropertyPill size={size} tone={empty ? "empty" : "default"} icon={hugeicon(Tag01Icon, size)} {...props}>
      {empty ? "Labels" : labels.join(", ")}
    </PropertyPill>
  )
}

/**
 * Due date, already formatted (`Dec 4`). Overdue dates turn yellow with a warning triangle and
 * can say how late (`1 day late`). No date shows "Due date" in gray.
 */
function TaskDuePill({
  due,
  overdue = false,
  late,
  size,
  ...props
}: PillProps & { due?: string | null; overdue?: boolean; late?: string }) {
  if (!due) {
    return (
      <PropertyPill size={size} tone="empty" icon={hugeicon(Calendar03Icon, size)} {...props}>
        Due date
      </PropertyPill>
    )
  }
  if (overdue) {
    return (
      <PropertyPill size={size} tone="warning" icon={hugeicon(Alert02Icon, size)} {...props}>
        {late ? `${due} · ${late}` : due}
      </PropertyPill>
    )
  }
  return (
    <PropertyPill size={size} icon={hugeicon(Calendar03Icon, size)} {...props}>
      {due}
    </PropertyPill>
  )
}

/** The project, with its team's square. */
function TaskProjectPill({
  name,
  teamColor,
  teamIcon,
  size,
  ...props
}: PillProps & { name: string; teamColor: string; teamIcon?: IconSvgElement }) {
  return (
    <PropertyPill
      size={size}
      icon={<TeamSquare color={teamColor} icon={teamIcon} size={size === "sm" ? 12 : 14} />}
      {...props}
    >
      {name}
    </PropertyPill>
  )
}

export {
  PropertyPill,
  TaskAssigneePill,
  TaskDuePill,
  TaskLabelsPill,
  TaskPriorityPill,
  TaskProjectPill,
  TaskStatusPill,
  propertyPillVariants,
}
