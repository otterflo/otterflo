import { FirstLightFileIcon } from "@otterflo/ui/components/first-light-file-icon";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import type { NodeRole } from "./display-name";
import { ProjectIcon, ProjectsIcon, TasksFolderIcon } from "@/features/tasks/work-icons";
import { MemoryIcon } from "@/features/memory/memory-icon";
import { SkillIcon } from "@/features/skills/skill-icon";
import { DesignNodeIcon } from "@/features/design/kinds/kind-icon";
import { DesignIcon, FOLDER_MARK_COLOR, FileIcon, FolderIcon } from "./file-icon";

/** Workspace roles take precedence over extensions. A known task status stays visible. */
export function NodeIcon({
  name,
  mediaType,
  role,
  status,
  className,
  strokeWidth = 1.5,
  nodeId,
}: {
  /** A design's node: its mark follows its kind (a CAD model's cube, a circuit board's chip). */
  nodeId?: string | null;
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
  if (role === "projects") return <ProjectsIcon strokeWidth={strokeWidth} className={cn(className, FOLDER_MARK_COLOR)} />;
  if (role === "design") return nodeId ? <DesignNodeIcon nodeId={nodeId} strokeWidth={strokeWidth} className={className} /> : <DesignIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "skill") return <SkillIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "memory") return <MemoryIcon strokeWidth={strokeWidth} className={className} />;
  if (role === "task" && status) return <TaskStatusIcon status={status} className={cn("size-4", className)} />;
  if (role === "projectFolder" || role === "project") return <ProjectIcon className={className} />;
  if (role === "task") return <FirstLightFileIcon kind="task" className={className} />;
  return <FileIcon name={name} mediaType={mediaType} strokeWidth={strokeWidth} className={className} />;
}
