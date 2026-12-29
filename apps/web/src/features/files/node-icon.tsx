import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { DesignNodeIcon } from "@/features/design/kinds/kind-icon";
import type { NodeRole } from "./display-name";
import { FileIcon } from "./file-icon";

/** Workspace roles take precedence over extensions. A known task status stays visible. */
export function NodeIcon({
  name,
  mediaType,
  role,
  status,
  className,
  nodeId,
}: {
  /** A design's node: its icon follows its kind (a CAD model's, a circuit board's). */
  nodeId?: string | null;
  name: string;
  mediaType?: string | null;
  role: NodeRole;
  /** A task's status on the board (its last good one while the file needs fixing). */
  status?: TaskStatus | null;
  className?: string;
}) {
  if (role === "page" || role === "file") return <FileIcon name={name} mediaType={mediaType} className={className} />;
  if (role === "task" && status) return <TaskStatusIcon status={status} className={cn("size-4", className)} />;
  if (role === "design" && nodeId) return <DesignNodeIcon nodeId={nodeId} className={className} />;
  return <ColorIcon name={ROLE_DRAWINGS[role]} className={className} />;
}
