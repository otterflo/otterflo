import { useMemo, useState, type RefObject } from "react";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskGroup } from "@otterflo/ui/components/task-list";
import { Alert02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { FOLDED_STATUSES, groupByStatus, LIST_STATUSES, taskKey, unplacedTasks } from "./board";
import { countText } from "./counts";
import { useEscape } from "./page-keys";
import type { PointedTask } from "./pointing";
import { useSeveral } from "./several";
import type { TaskLook } from "./task-look";
import { TaskRow } from "./task-row";
import type { TaskSummary } from "./types";

/** Tasks under one heading. */
export interface TaskGroupOf {
  key: string;
  /** Its mark, its name and its "+" are the status's own. */
  status?: TaskStatus;
  title?: string;
  mark?: PartIcon;
  tasks: readonly TaskSummary[];
  /** Folded until someone opens it. */
  folded?: boolean;
}

/** Tasks by status, in order of attention, with what can't be read first. A status with none has no heading. */
export function statusGroups(tasks: readonly TaskSummary[], { byDue = false }: { byDue?: boolean } = {}): TaskGroupOf[] {
  const groups = groupByStatus(tasks, byDue ? "as given" : "board");
  const broken = unplacedTasks(tasks);
  return [
    ...(broken.length > 0
      ? [{ key: "needs-fixing", title: "Needs fixing", mark: <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="text-destructive" />, tasks: broken }]
      : []),
    ...LIST_STATUSES.map((status) => ({
      key: status,
      status,
      tasks: groups.get(status)!,
      // What is due this week and still in the backlog counts there, so it shows without a click.
      folded: FOLDED_STATUSES.has(status) && !(byDue && status === "backlog"),
    })),
  ].filter((group) => group.tasks.length > 0);
}

/** Rows a group shows at first, and how many more each time someone asks. A row off the screen isn't drawn, so it can be many. */
const FIRST = 200;

/** Tasks in rows under headings: by status, or in the groups the page gives. */
export function ListView({
  groups,
  look,
  loading = false,
  onAdd,
  canChange,
  scopeName,
  cut,
  pointed,
  scroller,
}: {
  groups: readonly TaskGroupOf[];
  look: TaskLook;
  loading?: boolean;
  /** Left out for someone who may add none here. */
  onAdd?: (status: TaskStatus) => void;
  canChange: (task: TaskSummary) => boolean;
  scopeName?: string;
  /** The list of tasks was cut: these numbers have more behind them. */
  cut?: { done: boolean; open: boolean };
  pointed: PointedTask;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const [more, setMore] = useState<Readonly<Record<string, number>>>({});
  const isOpen = (group: TaskGroupOf) => Boolean(group.folded) === turned.has(group.key);
  const shown = useMemo(() => groups.map((group) => (isOpen(group) ? group.tasks.slice(0, FIRST + (more[group.key] ?? 0)) : [])), [groups, turned, more]);
  const several = useSeveral(shown, canChange, scopeName);
  useEscape(scroller, [several.clear, pointed.clear]);

  return (
    <>
      <div ref={scroller} data-slot="tasks-list" className="@container/page min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-6" aria-busy={loading || undefined}>
        {loading ? (
          <div aria-label="Loading tasks" className="flex flex-col gap-3 px-1 pt-2">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        ) : null}
        {groups.map((group, at) => {
          const { key, status, tasks } = group;
          const rows = shown[at]!;
          const open = isOpen(group);
          return (
            <TaskGroup
              key={key}
              status={status}
              title={group.title}
              mark={group.mark}
              count={countText(tasks.length, status === "done" || status === "canceled" ? cut?.done : status ? cut?.open : false)}
              open={open}
              onToggle={() =>
                setTurned((now) => {
                  const next = new Set(now);
                  if (!next.delete(key)) next.add(key);
                  return next;
                })
              }
              onAdd={status && onAdd ? () => onAdd(status) : undefined}
            >
              {rows.map((task) => (
                <TaskRow
                  key={taskKey(task)}
                  task={task}
                  look={look}
                  selected={Boolean(task.id && several.isSelected(task.id))}
                  pointed={pointed.key === taskKey(task)}
                  onAsk={pointed.ask}
                  onClick={several.onClick}
                  onKeyDown={several.onKeyDown}
                />
              ))}
              {open && tasks.length > rows.length ? (
                <button
                  type="button"
                  onClick={() => setMore((now) => ({ ...now, [key]: (now[key] ?? 0) + FIRST }))}
                  className="mt-1 h-8 rounded-md px-1.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
                >
                  {(tasks.length - rows.length).toLocaleString("en-US")} more
                </button>
              ) : null}
            </TaskGroup>
          );
        })}
      </div>
      {several.bar}
    </>
  );
}
