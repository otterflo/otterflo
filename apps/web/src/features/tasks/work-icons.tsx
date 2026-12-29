import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { cn } from "@otterflo/ui/lib/utils";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { ItemIcon } from "@/features/icons/item-icon";
import type { Project } from "./types";

/** A list of tasks: a team's board, All tasks, a `tasks` folder in Files. */
export function TasksIcon({ className }: { className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.tasks} className={className} />;
}

/** The Projects collection, including the All projects shortcut. */
export function ProjectsIcon({ className }: { className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.projects} className={className} />;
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
  const icon = <ColorIcon name={ROLE_DRAWINGS.project} className={cn(size === "xs" ? "size-3.5" : "size-4", className)} />;
  return project ? <ItemIcon nodeId={project.nodeId} icon={project.icon} size={size} className={className} fallback={icon} /> : icon;
}
