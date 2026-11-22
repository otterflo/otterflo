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
 * Task status (Paper board 07): rounded squares that fill up, like the team squares. Grey
 * before work starts, indigo while it moves, green when done. 16 by default; 14 in rows and
 * column headers, 12 in card strips.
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
  switch (status) {
    case "backlog":
      return (
        <svg {...common}>
          <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="4" stroke="var(--border-focus)" strokeWidth="1.5" strokeDasharray="2.4 2.1" />
        </svg>
      )
    case "todo":
      return (
        <svg {...common}>
          <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="4" stroke="var(--muted-foreground)" strokeWidth="1.5" />
        </svg>
      )
    case "in_progress":
      return (
        <svg {...common}>
          <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="4" stroke="var(--link)" strokeWidth="1.5" />
          <path d="M3.5 8.25H12.5V10.25C12.5 11.49 11.49 12.5 10.25 12.5H5.75C4.51 12.5 3.5 11.49 3.5 10.25V8.25Z" fill="var(--link)" />
        </svg>
      )
    case "in_review":
      return (
        <svg {...common}>
          <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="4" stroke="var(--link)" strokeWidth="1.5" />
          <path d="M3.5 5.75H12.5V10.25C12.5 11.49 11.49 12.5 10.25 12.5H5.75C4.51 12.5 3.5 11.49 3.5 10.25V5.75Z" fill="var(--link)" />
        </svg>
      )
    case "done":
      return (
        <svg {...common}>
          <rect x="1" y="1" width="14" height="14" rx="4.5" fill="var(--success)" />
          <path d="M4.75 8.25L7 10.5L11.25 5.75" stroke="var(--background)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case "canceled":
      return (
        <svg {...common}>
          <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="4" stroke="var(--border-focus)" strokeWidth="1.5" />
          <path d="M5.5 10.5L10.5 5.5" stroke="var(--border-focus)" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )
  }
}

/*
 * Task priority (Paper board 07): a flag. Ink for urgent and high, grey for medium, a smaller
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
          <path d="M6.5 19V7" stroke="var(--border-focus)" strokeWidth="2" strokeLinecap="round" />
          <path d="M6.5 7H16.5L14.5 10.5L16.5 14H6.5" stroke="var(--border-focus)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      )
    case "none":
      return <svg {...common} />
  }
}

export { TaskStatusIcon, TaskPriorityIcon }
