import { FirstLightFileIcon } from "@otterflo/ui/components/first-light-file-icon";
import { FolderCheckIcon, FolderKanbanIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ItemIcon } from "@/features/icons/item-icon";
import { BoardViewIcon } from "./task-bits";
import type { Project } from "./types";

/** A list of tasks: a team's board, All tasks, a `tasks` folder in Files. */
export function TasksIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <BoardViewIcon className={className} strokeWidth={strokeWidth} />;
}

/** The Tasks folder inside a project. */
export function TasksFolderIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={FolderKanbanIcon} strokeWidth={strokeWidth} aria-hidden className={cn("size-4 shrink-0", className)} />;
}

/** The Projects collection, including the All projects shortcut. */
export function ProjectsIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={FolderCheckIcon} strokeWidth={strokeWidth} aria-hidden className={cn("size-4 shrink-0", className)} />;
}

/** An individual project. Its folder and project.md share the same saved mark. */
export function ProjectIcon({
  project,
  size = "sm",
  className,
}: {
  project?: Pick<Project, "nodeId" | "icon">;
  size?: "xs" | "sm";
  className?: string;
}) {
  const fallback = <FirstLightFileIcon kind="project" size={size === "xs" ? 14 : 16} className={cn(size === "xs" ? "size-3.5" : "size-4", className)} />;
  return project ? <ItemIcon nodeId={project.nodeId} icon={project.icon} size={size} className={className} fallback={fallback} /> : fallback;
}
