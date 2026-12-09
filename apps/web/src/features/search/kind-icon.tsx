import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { ItemIcon } from "@/features/icons";
import { CheckmarkSquare02Icon, File02Icon, GridViewIcon, HugeiconsIcon, MessageCircleIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { TASK_STATUSES, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import type { SearchKind, SearchResult } from "./api";

/** The side panel's and the kind pill's icons: Everything, Files, Chats, Tasks. */
export const KIND_ICONS: Record<SearchKind | "all", IconSvgElement> = {
  all: GridViewIcon,
  file: File02Icon,
  chat: MessageCircleIcon,
  task: CheckmarkSquare02Icon,
};

const isTaskStatus = (value: string | null): value is TaskStatus => value !== null && (TASK_STATUSES as readonly string[]).includes(value);

/** A result's 16px mark: the file's kind, a chat bubble, or the task's status square. */
export function ResultIcon({ result, className }: { result: SearchResult; className?: string }) {
  if (result.kind === "task" && isTaskStatus(result.status)) return <TaskStatusIcon status={result.status} className={cn("mt-px", className)} />;
  if (result.kind === "file" && (result.item === "design" || result.item === "skill" || result.item === "memory")) {
    return <ItemIcon nodeId={result.nodeId} className={className} fallback={<NodeIcon name={result.title ?? ""} role={result.item} className={cn("size-4 shrink-0 text-muted-foreground", className)} />} />;
  }
  if (result.kind === "file" && result.item === "project") {
    // The project's icon is on its folder.
    return <ItemIcon nodeId={result.iconNode ?? null} className={className} fallback={<NodeIcon name="project.md" role="project" className={cn("size-4 shrink-0 text-muted-foreground", className)} />} />;
  }
  if (result.kind === "file") {
    const name = result.title ?? result.path?.split("/").pop() ?? "";
    // A project.md shows the project's mark, like the files tree (W74).
    const fallback = <NodeIcon name={name} role={fileRoleAt(name, result.path)} className={cn("size-4 shrink-0 text-muted-foreground", className)} />;
    return <ItemIcon nodeId={result.nodeId} className={className} fallback={fallback} />;
  }
  return <HugeiconsIcon icon={KIND_ICONS[result.kind]} strokeWidth={1.5} aria-hidden className={cn("size-4 shrink-0 text-muted-foreground", className)} />;
}
