import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { FolderAddIcon, HugeiconsIcon, TaskAdd01Icon } from "@otterflo/ui/lib/icons";
import { ItemIcon } from "@/features/icons";
import { taskLabel } from "@/features/search/row-facts";
import { useRowFacts } from "@/features/search/use-row-facts";
import { ProjectsIcon, TasksIcon } from "./work-icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { matchText, rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { taskFileOf } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { tasksQuery } from "./queries";
import { useComposerDefaults } from "./quick-create";
import { useCanAddTasks } from "./task-files";
import { tasksUi } from "./tasks-ui";

const MAX_TASKS = 6;

/** The query after the person stops typing for a moment, so the palette doesn't search every key. */
function useSettled(value: string, delayMs = 180): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/**
 * Tasks in the ⌘K palette: New task (the C composer), New project and the lists, then tasks whose
 * ID, title or description match. Only while typing, so an empty palette stays about files. A task
 * opens where it opens from the activity the tab shows (shell/open-item.ts): its task page in
 * Files, else in Tasks.
 */
export const taskCommands: CommandSource = {
  id: "tasks",
  order: 30,
  useGroups(query) {
    const { workspace } = useActiveWorkspace();
    const navigate = useNavigate();
    const opener = useOpenItem();
    const tree = useTreeState();
    const defaults = useComposerDefaults(workspace.id);
    const canAdd = useCanAddTasks()();
    const facts = useRowFacts();
    const trimmed = query.trim();
    const settled = useSettled(trimmed);
    const search = useQuery({
      ...tasksQuery(workspace.id, { q: settled }),
      enabled: settled.length >= 2,
      staleTime: 10_000,
    });
    if (!trimmed) return [];

    // The boxes for new ones are on every screen (the shell's overlays), so they open in place.
    const add: CommandEntry[] = [
      {
        id: "task:new",
        label: "New task",
        icon: <HugeiconsIcon icon={TaskAdd01Icon} strokeWidth={1.5} />,
        hint: "c",
        run: () => tasksUi.openQuickCreate(defaults()),
      },
      {
        id: "task:new-project",
        label: "New project",
        icon: <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />,
        run: () => tasksUi.openCreateProject({ teamId: defaults().teamId }),
      },
    ];
    const actions: CommandEntry[] = [
      ...(canAdd ? add : []),
      {
        id: "task:mine",
        label: "My tasks",
        icon: <TasksIcon />,
        run: () => void navigate(at.tasks()),
      },
      {
        id: "task:due",
        label: "Due this week",
        icon: <TasksIcon />,
        run: () => void navigate(at.dueTasks()),
      },
      {
        id: "task:all",
        label: "All tasks",
        icon: <TasksIcon />,
        run: () => void navigate(at.allTasks()),
      },
      {
        id: "task:all-projects",
        label: "All projects",
        icon: <ProjectsIcon />,
        run: () => void navigate(at.allProjects()),
      },
    ];
    const matchedActions = rankByMatch(actions, trimmed, (action) => action.label).map(({ item, match }) => ({
      ...item,
      highlight: match.ranges,
    }));

    const tasks: CommandEntry[] = settled === trimmed
      ? (search.data ?? [])
          .filter((task) => task.id && task.status)
          .slice(0, MAX_TASKS)
          .map((task) => ({
            id: `task:${task.id}`,
            label: taskLabel(task.id, task.title, trimmed),
            highlight: matchText(trimmed, taskLabel(task.id, task.title, trimmed))?.ranges ?? [],
            icon: <ItemIcon icon={task.icon ?? null} fallback={<TasksIcon />} />,
            ...facts.task(task),
            opens: { kind: "task", id: task.id!, title: task.title, file: taskFileOf(task, tree) },
            run: () => opener.open({ kind: "task", id: task.id!, title: task.title, file: taskFileOf(task, tree) }),
          }))
      : [];

    return [{ heading: "Tasks", entries: [...matchedActions, ...tasks] }];
  },
};
