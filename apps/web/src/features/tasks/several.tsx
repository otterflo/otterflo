import { useCallback, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { SelectionBar } from "./batch-bar";
import { canFinish, useMarkDone } from "./mark-done";
import { runnableIds, selectableIds, useTaskSelection } from "./selection";
import type { TaskSummary } from "./types";

export interface Several {
  isSelected: (taskId: string) => boolean;
  onClick: (event: MouseEvent, task: TaskSummary) => void;
  onKeyDown: (event: KeyboardEvent, task: TaskSummary) => void;
  /** Picks these and opens Run on them. */
  runAll: (tasks: readonly TaskSummary[]) => void;
  /** Lets go of what is picked. True when something was. */
  clear: () => boolean;
  /** The bar for what is picked, or null. It lies over the foot of the page. */
  bar: ReactNode;
}

/**
 * Picking several tasks on a board or in a list: with X, shift-click and ⌘A, and the bar that runs an
 * agent on all of them or marks them done. `shown` is what the screen shows, a list for each column or
 * group. Only tasks the person can change are picked, since that is what the bar does.
 */
export function useSeveral(shown: readonly (readonly TaskSummary[])[], canChange: (task: TaskSummary) => boolean, scopeName?: string): Several {
  const { workspace } = useActiveWorkspace();
  const markDone = useMarkDone(workspace.id);
  const lists = useMemo(() => shown.map((tasks) => selectableIds(tasks.filter(canChange))), [shown, canChange]);
  const order = useMemo(() => lists.flat(), [lists]);
  const groupOf = useCallback((id: string) => lists.find((ids) => ids.includes(id)) ?? [], [lists]);
  const { selection, ids, clear, replace, onTaskClick, onTaskKeyDown } = useTaskSelection(order, groupOf);
  const [picking, setPicking] = useState(false);
  const byId = useMemo(() => new Map(shown.flat().flatMap((task) => (task.id ? [[task.id, task] as const] : []))), [shown]);
  const titles = useMemo(() => new Map([...byId].map(([id, task]) => [id, task.title])), [byId]);
  const picked = ids.flatMap((id) => byId.get(id) ?? []);
  const finishable = picked.filter(canFinish);
  const end = () => {
    setPicking(false);
    clear();
  };
  return {
    isSelected: (taskId) => selection.ids.has(taskId),
    onClick: useCallback((event, task) => (task.id ? onTaskClick(event, task.id) : undefined), [onTaskClick]),
    onKeyDown: useCallback((event, task) => (task.id ? onTaskKeyDown(event, task.id) : undefined), [onTaskKeyDown]),
    runAll: (tasks) => {
      replace(runnableIds(tasks.filter(canChange)));
      setPicking(true);
    },
    clear: () => {
      // With the picker open, Escape closes that alone.
      if (picking || ids.length === 0) return false;
      clear();
      return true;
    },
    bar:
      ids.length > 0 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-3">
          <SelectionBar
            className="pointer-events-auto"
            workspaceId={workspace.id}
            taskIds={ids}
            titles={titles}
            scopeName={scopeName ?? workspace.name}
            open={picking}
            onOpenChange={setPicking}
            onMarkDone={
              finishable.length > 0
                ? () => {
                    end();
                    void markDone(finishable);
                  }
                : undefined
            }
            onClear={end}
          />
        </div>
      ) : null,
  };
}
