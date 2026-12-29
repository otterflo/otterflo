import * as React from "react"
import { cn } from "cn"

import {
  taskPriorityLabels,
  taskStatusLabels,
  type TaskPriority,
  type TaskStatus,
} from "@otterflo/ui/lib/tasks"

type IconProps = Omit<React.ComponentProps<"svg">, "children"> & {
  /** Adds a label for screen readers. Without it the icon is decorative. */
  label?: string | boolean
}

function a11y(label: string | boolean | undefined, fallback: string) {
  if (!label) return { "aria-hidden": true as const }
  return { role: "img" as const, "aria-label": label === true ? fallback : label }
}

/*
 * A task's status, as a circle that fills up: open to do, half full in progress, three quarters in
 * review, whole with a check when done. Backlog is dashed, and one that was given up has a line through
 * it. 14 in rows and headings, 16 alone. The size of what is drawn never changes with the status.
 */
function TaskStatusIcon({ status, label, className, ...props }: IconProps & { status: TaskStatus }) {
  const common = {
    viewBox: "0 0 16 16",
    fill: "none",
    "data-slot": "task-status-icon",
    "data-status": status,
    className: cn("size-4 shrink-0", className),
    ...a11y(label, taskStatusLabels[status]),
    ...props,
  }
  const ring = (color: string, dashes?: string) => <circle cx="8" cy="8" r="6.2" stroke={`var(--${color})`} strokeWidth="1.6" strokeDasharray={dashes} />
  switch (status) {
    case "backlog":
      return <svg {...common}>{ring("status-todo", "2.4 2.47")}</svg>
    case "todo":
      return <svg {...common}>{ring("status-todo")}</svg>
    case "in_progress":
      return (
        <svg {...common}>
          {ring("status-progress")}
          <path d="M8 4A4 4 0 0 1 8 12Z" fill="var(--status-progress)" />
        </svg>
      )
    case "in_review":
      return (
        <svg {...common}>
          {ring("review")}
          <path d="M8 8V4A4 4 0 1 1 4 8Z" fill="var(--review)" />
        </svg>
      )
    case "done":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="7" fill="var(--status-done)" />
          <path d="M5 8.3L7.2 10.4L11 6.2" stroke="var(--status-done-check)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case "canceled":
      return (
        <svg {...common}>
          {ring("status-todo")}
          <path d="M5.4 8H10.6" stroke="var(--status-todo)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )
  }
}

/*
 * Task priority (Paper board 07): a flag. Ink for urgent and high, gray for medium, a smaller
 * light flag for low, nothing for none (the slot keeps its width so rows line up).
 */
function TaskPriorityIcon({ priority, label, className, ...props }: IconProps & { priority: TaskPriority }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    "data-slot": "task-priority-icon",
    "data-priority": priority,
    className: cn("size-4 shrink-0", className),
    ...a11y(label, taskPriorityLabels[priority]),
    ...props,
  }
  switch (priority) {
    case "urgent":
      return (
        <svg {...common}>
          <path d="M5 21V4" stroke="var(--foreground)" strokeWidth="2" strokeLinecap="round" />
          <path d="M5 4H18L15.5 8.75L18 13.5H5V4Z" fill="var(--foreground)" stroke="var(--foreground)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      )
    case "high":
      return (
        <svg {...common}>
          <path d="M5 21V4" stroke="var(--foreground)" strokeWidth="2" strokeLinecap="round" />
          <path d="M5 4H18L15.5 8.75L18 13.5H5" stroke="var(--foreground)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      )
    case "medium":
      return (
        <svg {...common}>
          <path d="M5 21V4" stroke="var(--muted-foreground)" strokeWidth="2" strokeLinecap="round" />
          <path d="M5 4H18L15.5 8.75L18 13.5H5" stroke="var(--muted-foreground)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      )
    case "low":
      return (
        <svg {...common}>
          <path d="M6.5 19V7" stroke="var(--line-number)" strokeWidth="2" strokeLinecap="round" />
          <path d="M6.5 7H16.5L14.5 10.5L16.5 14H6.5" stroke="var(--line-number)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      )
    case "none":
      return <svg {...common} />
  }
}

export { TaskStatusIcon, TaskPriorityIcon }
