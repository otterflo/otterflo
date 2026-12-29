import { useState } from "react";
import { NewProjectDialog } from "./new-project-dialog";
import { NewTaskDialog } from "./new-task-dialog";
import { tasksUi, useTasksUi } from "./tasks-ui";

/** What a box was opened with, kept while it closes, and another number for each opening, so it starts anew. */
function useOpening<T extends object>(asked: T | null, empty: T): { open: boolean; opening: number; with: T } {
  const [last, setLast] = useState({ asked: asked ?? empty, opening: 0 });
  if (asked && asked !== last.asked) setLast({ asked, opening: last.opening + 1 });
  return { open: asked !== null, opening: last.opening, with: last.asked };
}

const NOTHING_ASKED = {};

/** The boxes for a new task and a new project, on every screen. */
export function TaskDialogs() {
  const ui = useTasksUi();
  const task = useOpening(ui.quickCreate, NOTHING_ASKED);
  const project = useOpening<{ teamId?: string }>(ui.createProject, NOTHING_ASKED);
  return (
    <>
      <NewTaskDialog open={task.open} opening={task.opening} defaults={task.with} onClose={tasksUi.closeQuickCreate} />
      <NewProjectDialog open={project.open} opening={project.opening} teamId={project.with.teamId} onClose={tasksUi.closeCreateProject} />
    </>
  );
}
