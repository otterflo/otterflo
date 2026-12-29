import type { About } from "@/features/chats/beside/about";
import { ItemIcon } from "@/features/icons/item-icon";
import type { Project, TaskSummary } from "./types";
import { ProjectIcon, TasksIcon } from "./work-icons";

/*
 * What a message is about beside a task and a project (features/chats/beside/about.ts), on their own
 * pages and in the files they are made of.
 */

export const aboutTask = ({ id, title, nodeId, icon }: Pick<TaskSummary, "title" | "nodeId" | "icon"> & { id: string }): About => ({
  kind: "task",
  id,
  label: title,
  icon: <ItemIcon nodeId={nodeId} icon={icon} size="xs" fallback={<TasksIcon className="size-3.5" />} />,
  placeholder: "Ask about this task",
});

export const aboutProject = (project: Pick<Project, "id" | "name" | "nodeId" | "icon">): About => ({
  kind: "project",
  id: project.id,
  label: project.name,
  icon: <ProjectIcon project={project} size="xs" />,
  placeholder: "Ask about this project",
});
