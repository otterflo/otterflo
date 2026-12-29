import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import type { TaskTag } from "./task-display";
import { pageStem, displayNameOfPath } from "@/features/files/display-name";
import { FixWithAgent } from "@/features/fixes/fix-with-agent";
import { ItemIcon } from "@/features/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn } from "@/lib/links";
import { useCanChangeTask, useOpenTaskFile } from "./task-files";
import type { TaskSummary } from "./types";

/*
 * A task file that doesn't read cleanly never leaves the board or the list. With an ID and a status
 * (read now or kept from its last good version) it stays in its column, with its last good title and the
 * tag "Needs fixing". Without them it waits in a column or a group of its own, which is first.
 */

/** Its tag. It is broken, and it doesn't wait for the person reading, so it is red. */
export const NEEDS_FIXING: TaskTag = { tone: "red", text: "Needs fixing" };

/** "No properties", "No status" or "No ID": what keeps a file out of the columns. */
export function missingLabel(task: Pick<TaskSummary, "id" | "status">): string {
  if (!task.id && !task.status) return "No properties";
  return task.id ? "No status" : "No ID";
}

/** The name of a file that never read as a task: its title (from its file name), without ".md". */
export function unplacedTitle(task: Pick<TaskSummary, "title" | "path">): string {
  return task.title?.trim() || pageStem(displayNameOfPath(task.path));
}

/**
 * The link of a task, whole or broken: its page with an ID, else its file in Home, which says what is
 * wrong. `ownIcon` puts the icon someone gave it before its words.
 */
export function TaskLink({ task, ownIcon = false, children, ...props }: Omit<ComponentProps<"a">, "href"> & { task: TaskSummary; ownIcon?: boolean }) {
  const words = (
    <>
      {ownIcon && task.icon ? <ItemIcon icon={task.icon} size="xs" fallback={null} className="ms-0.5 me-1.5 inline-flex align-[-2px]" /> : null}
      {children}
    </>
  );
  return task.id ? (
    <Link {...at.task({ id: task.id, title: task.title })} {...props}>
      {words}
    </Link>
  ) : (
    <FileLink task={task} {...props}>
      {words}
    </FileLink>
  );
}

function FileLink({ task, onClick, ...props }: Omit<ComponentProps<"a">, "href"> & { task: TaskSummary }) {
  const openFile = useOpenTaskFile();
  const { workspace } = useActiveWorkspace();
  return (
    <a
      {...props}
      href={task.nodeId ? pathIn(workspace.slug, at.file({ id: task.nodeId, name: task.path.split("/").pop() })) : undefined}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openFile(task);
      }}
    />
  );
}

/** "Fix with agent" on a file that never read as a task, for someone who can change it. */
export function FixTask({ task, className }: { task: TaskSummary; className?: string }) {
  const canChange = useCanChangeTask();
  return <FixWithAgent path={task.path} problem={task.error} canWrite={canChange(task)} variant="ghost" size="sm" className={className} />;
}
