import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import type { NodeRole } from "./display-name";
import { ProjectIcon, TasksFolderIcon } from "@/features/tasks/work-icons";
import { MemoryIcon } from "@/features/memory/memory-icon";
import { SkillIcon } from "@/features/skills/skill-icon";
import { DesignIcon, FOLDER_MARK_COLOR, FileIcon, FolderIcon } from "./file-icon";

/*
 * A file's mark by what it is (W74): a task shows its status, a project.md the project's folder
 * with a tick, a page the page icon, a design its palette, a skill its teal wand, a memory file
 * (MEMORY.md where memory lives) the bookmark, other files the icon for their kind.
 * Work's folders look as they do in Work: a `tasks` folder its board, a project's folder its project mark,
 * in the folder blue (docs/design.md, "File icons").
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
  if (role === "tasks") return <TasksFolderIcon strokeWidth={strokeWidth} className={cn(className, FOLDER_MARK_COLOR)} />;
  if (role === "projectFolder" || role === "projects") return <ProjectIcon strokeWidth={strokeWidth} className={cn(className, FOLDER_MARK_COLOR)} />;
  if (role === "design") return <DesignIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "skill") return <SkillIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "memory") return <MemoryIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "task" && status) return <TaskStatusIcon status={status} className={cn("size-4", className)} />;
  if (role === "project") return <ProjectIcon strokeWidth={strokeWidth} className={cn("text-primary", className)} />;
  // A task file that hasn't read as a task yet is a page until it does.
  return <FileIcon name={role === "task" ? "task.md" : name} mediaType={mediaType} strokeWidth={strokeWidth} className={className} />;
}
