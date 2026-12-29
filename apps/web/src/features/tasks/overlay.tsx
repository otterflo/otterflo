import { Suspense, useState } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyPart } from "@/lib/lazy-part";
import { useQuickCreateKey } from "./quick-create";
import { useTasksUi } from "./tasks-ui";

const TaskDialogs = lazyPart(() => import("./task-dialogs").then((module) => ({ default: module.TaskDialogs })));

/**
 * The task composer and the new project dialog on every screen (the shell's `overlays` slot): C
 * opens the composer wherever the person is, on the team or project in view, and ⌘K's New task
 * and New project open them in place. The dialogs load the first time one opens, then stay
 * mounted so they can animate closed.
 */
export function TasksOverlay() {
  const { workspace } = useActiveWorkspace();
  useQuickCreateKey(workspace.id);
  const ui = useTasksUi();
  const open = ui.quickCreate !== null || ui.createProject !== null;
  const [loaded, setLoaded] = useState(open);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <TaskDialogs />
    </Suspense>
  );
}
