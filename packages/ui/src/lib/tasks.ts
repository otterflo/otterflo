/**
 * Task and run vocabulary for the presentational task components. Names match
 * contracts/tasks-api.md and contracts/agent-runs.md.
 */

export const TASK_STATUSES = ["backlog", "todo", "in_progress", "in_review", "done", "canceled"] as const
export type TaskStatus = (typeof TASK_STATUSES)[number]

export const TASK_PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

export const RUN_STATUSES = ["queued", "running", "waiting_approval", "finished", "failed", "stopped"] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

/** Sentence-case names, as the board shows them. */
export const taskStatusLabels: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  canceled: "Canceled",
}

export const taskPriorityLabels: Record<TaskPriority, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
  none: "No priority",
}

/** `assignee` in the tasks API: a person or an agent. */
export interface TaskAssignee {
  type: "user" | "agent"
  id: string
  name: string
}

/** Initials for a person's avatar: "Alex Morgan" → "AM", "Robin" → "R". */
export function initials(name: string, max = 2): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return parts
    .slice(0, max)
    // By character, not by code unit: a name can start with an emoji or a letter outside the first plane.
    .map((part) => ([...part][0] ?? "").toUpperCase())
    .join("")
}
