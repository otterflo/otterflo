import { FolderCheckIcon, FolderKanbanIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { BoardViewIcon } from "./task-bits";

/*
 * Work's two marks, the same wherever a list of tasks or a project shows: Work's side panel and
 * pages, and Files (a team's `tasks` folder, a project's folder and its project.md).
 */

/** A list of tasks: a team's board, All tasks, a `tasks` folder in Files. */
export function TasksIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <BoardViewIcon className={className} strokeWidth={strokeWidth} />;
}

/** A project's Tasks folder in Files' tree: a folder with a board in it, as a project's folder is a folder with a check. */
export function TasksFolderIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={FolderKanbanIcon} strokeWidth={strokeWidth} aria-hidden className={cn("size-4 shrink-0", className)} />;
}

/** A project: a folder with project.md, in Work and in Files. */
export function ProjectIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={FolderCheckIcon} strokeWidth={strokeWidth} aria-hidden className={cn("size-4 shrink-0", className)} />;
}
