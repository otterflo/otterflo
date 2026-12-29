import { useMemo, useRef, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { errorMessage } from "./api";
import { BoardView } from "./board-view";
import { ListView, statusGroups, type TaskGroupOf } from "./list-view";
import { usePointedTask } from "./pointing";
import { RunGroupStrip } from "./run-groups";
import type { TaskLook } from "./task-look";
import type { TaskView } from "./task-paths";
import type { TaskStatus, TaskSummary } from "./types";

export interface TasksViewProps {
  /** What the page shows, the finished ones too. Undefined until the tasks are known. */
  tasks: readonly TaskSummary[] | undefined;
  /** Why they aren't known. Left out while an older list is still there. */
  error?: unknown;
  onRetry: () => void;
  view: TaskView;
  look: TaskLook;
  /** The list's own headings, where it isn't by status. */
  groups?: readonly TaskGroupOf[];
  /** By due date: a card has no place of its own in a column. */
  byDue?: boolean;
  /** The list of tasks was cut: these numbers have more behind them. */
  cut?: { done: boolean; open: boolean };
  /** Left out for someone who may add none here. */
  onAdd?: (status: TaskStatus) => void;
  canChange: (task: TaskSummary) => boolean;
  /** Where agents started here work: the team's or project's name. */
  scopeName?: string;
  /** A filter is on, so nothing to show means that nothing matches. */
  filtered: boolean;
  onClearFilters: () => void;
  /** What the page says when it has nothing. Without it a board shows its empty columns. */
  empty?: ReactNode;
}

/**
 * The tasks of a page: a board or a list, with the ring round the one that is asked about, which stays
 * when the person changes from one to the other. Every page of tasks and a project's tasks are this.
 */
export function TasksView({ tasks, error, onRetry, view, look, groups, byDue = false, cut, onAdd, canChange, scopeName, filtered, onClearFilters, empty }: TasksViewProps) {
  const { workspace } = useActiveWorkspace();
  const scroller = useRef<HTMLDivElement>(null);
  const shown = tasks ?? NONE;
  const pointed = usePointedTask(shown, scroller, view);
  const byStatus = useMemo(() => (groups || view === "board" ? NO_GROUPS : statusGroups(shown, { byDue })), [groups, view, shown, byDue]);
  const loading = tasks === undefined;

  if (loading && error) {
    return (
      <EmptyState
        title="Can't show these tasks"
        note={errorMessage(error)}
        action={
          <Button variant="outline" size="page" onClick={onRetry}>
            Try again
          </Button>
        }
      />
    );
  }
  if (!loading && shown.length === 0 && filtered) {
    return (
      <EmptyState
        title="Nothing matches"
        action={
          <Button variant="outline" size="page" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      />
    );
  }
  if (!loading && shown.length === 0 && (empty || view === "list")) return empty ?? <EmptyState title="No tasks here yet" />;

  const parts = { look, loading, onAdd, canChange, scopeName, cut, pointed, scroller };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <RunGroupStrip workspaceId={workspace.id} workspaceName={workspace.name} className="mx-6 mb-4 shrink-0" />
      {view === "board" ? <BoardView tasks={shown} byDue={byDue} {...parts} /> : <ListView groups={groups ?? byStatus} {...parts} />}
    </div>
  );
}

const NONE: readonly TaskSummary[] = [];
const NO_GROUPS: readonly TaskGroupOf[] = [];
