import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { FolderCheckIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import type { NodeRole } from "./display-name";
import { DesignIcon, FileIcon, FolderIcon } from "./file-icon";

/*
 * A file's mark by what it is (W74): a task shows its status, a project.md the project's folder
 * with a tick, a page the page icon, a design its shapes, other files the icon for their kind.
 */
export function NodeIcon({
  name,
  mediaType,
  role,
  status,
  className,
  strokeWidth = 1.5,
}: {
  name: string;
  mediaType?: string | null;
  role: NodeRole;
  /** A task's status on the board (its last good one while the file needs fixing). */
  status?: TaskStatus | null;
  className?: string;
  strokeWidth?: number;
}) {
  if (role === "folder") return <FolderIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "design") return <DesignIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "task" && status) return <TaskStatusIcon status={status} className={cn("size-4", className)} />;
  if (role === "project") {
    return <HugeiconsIcon icon={FolderCheckIcon} strokeWidth={strokeWidth} aria-hidden className={cn("text-primary", className)} />;
  }
  // A task file that hasn't read as a task yet is a page until it does.
  return <FileIcon name={role === "task" ? "task.md" : name} mediaType={mediaType} strokeWidth={strokeWidth} className={className} />;
}
