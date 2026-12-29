import type { ReactNode } from "react";
import { TaskCodeCard } from "@/features/github/task-code";
import { canManageWorkspace } from "@/features/settings/permissions";
import { AgentsItStarted } from "@/features/swarms/task-lines";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { DesignToApprove } from "./design-to-approve";
import type { RunView } from "./run-events";
import { TaskDesigns } from "./task-designs";
import type { Task } from "./types";

/*
 * What belongs to a task besides its description, under it wherever the task opens: a design request's
 * design, the designs it points at, the code it changed and the tasks its agents gave to others. Each is
 * there only when there is something in it.
 */

export function TaskOwnParts({
  task,
  live,
  folderPath,
  canChange,
  children,
}: {
  task: Task;
  live: RunView | null;
  /** The folder agents work in: its project's, or its team folder. */
  folderPath: string | null;
  canChange: boolean;
  /** What GitHub says of the newest run's work, where that run doesn't stand above the description. */
  children?: ReactNode;
}) {
  const { me, workspace } = useActiveWorkspace();
  return (
    <>
      <DesignToApprove task={task} />
      <TaskDesigns task={task} folderPath={folderPath} canChange={canChange} />
      <TaskCodeCard
        workspaceId={workspace.id}
        taskId={task.id!}
        live={live}
        canChangeWatch={canManageWorkspace(workspace.role) || (task.startedBy?.type === "user" && task.startedBy.id === me.user.id)}
      />
      {children}
      <AgentsItStarted task={task} />
    </>
  );
}
