import { useQueries } from "@tanstack/react-query";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { taskFileOf } from "@/shell/open-item";
import { taskQuery } from "@/features/tasks/queries";
import type { Task } from "@/features/tasks/types";
import { openHere } from "../../item-card";
import { ONCE, useItems, useOpening, useTree } from "../../item-resolve";
import { rangeLabel, sharedTitle, titleInRange, type TaskRange } from "../range";
import { rangeStatus, rangeTrailing, taskTrailing } from "../record-facts";
import { RecordPanel } from "../record-panel";
import { RecordPerson, RecordRow, RecordRowSkeleton } from "../record-row";
import type { RecordKindProps } from "./common";

/*
 * Related tasks as one row (Paper "Chat · Record cards library", 02): `GEN-2 – GEN-5`, the words
 * their titles share, how many. Open: the agent's note, then one compact row per task (its status,
 * key, what its title adds, its own fact), each a link to it. Tasks the person can't see are left out.
 */

/** The first task's status with a second one behind it: several tasks. */
function RangeIcon({ status }: { status: TaskStatus | null }) {
  return (
    <span className="relative flex size-4 items-center">
      <span aria-hidden className="absolute top-1/2 left-1 size-3 -translate-y-1/2 rounded-[4px] border-[1.5px] border-border-focus" />
      <span className="relative flex rounded-[4px] bg-card [&_svg]:size-3.5">{status ? <TaskStatusIcon status={status} /> : null}</span>
    </span>
  );
}

export function TaskRangeRecord({ range, rowId, note, fallback }: RecordKindProps & { range: TaskRange }) {
  const items = useItems();
  const tree = useTree();
  const opening = useOpening();
  const queries = useQueries({ queries: range.keys.map((key) => ({ ...taskQuery(items.workspaceId, key), ...ONCE })) });
  if (queries.some((query) => query.isPending)) return <RecordRowSkeleton />;
  const tasks = queries.map((query) => query.data).filter((task): task is Task => Boolean(task?.id));
  if (!tasks.length) return fallback;
  const shared = sharedTitle(tasks.map((task) => task.title));
  const first = tasks[0]!;
  const goTo = (task: Task) => opening({ kind: "task", id: task.id!, title: task.title, file: taskFileOf(task, tree) });
  const go = goTo(first);
  const assignee = tasks.every((task) => task.assignee && task.assignee.id === first.assignee?.id) ? first.assignee : null;
  return (
    <RecordRow
      id={rowId}
      kind="task-range"
      href={go.href}
      onGo={go.onOpen}
      icon={<RangeIcon status={rangeStatus(tasks)} />}
      prefix={rangeLabel(range)}
      title={shared ?? first.title}
      lane={<RecordPerson person={assignee} />}
      trailing={rangeTrailing(tasks, range.keys.length)}
      tooltip={tasks.map((task) => `${task.id} ${task.title}`).join("\n")}
    >
      {note ? <RecordPanel note={note} /> : null}
      <ul className={cn("m-0 flex list-none flex-col bg-muted/40 p-0 [&>li+li]:border-t [&>li+li]:border-border/60", note ? "border-t border-border" : "")}>
        {tasks.map((task) => {
          const to = goTo(task);
          const fact = taskTrailing(task, items.now);
          return (
            <li key={task.id} data-record-sub="">
              <a
                href={to.href}
                onClick={(event) => openHere(event, to.onOpen)}
                title={`${task.id} ${task.title}`}
                className="flex h-[34px] items-center gap-2 pr-3 pl-[56px] text-[13px] leading-[18px] no-underline outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
              >
                {task.status ? <TaskStatusIcon status={task.status} className="size-3" /> : <span className="size-3 shrink-0" />}
                <span className="w-[52px] shrink-0 text-muted-foreground">{task.id}</span>
                <span className="min-w-0 flex-1 truncate text-foreground">{titleInRange(task.title, shared)}</span>
                {fact ? <span className={cn("shrink-0", fact.tone === "destructive" ? "text-destructive" : "text-muted-foreground")}>{fact.text}</span> : null}
              </a>
            </li>
          );
        })}
      </ul>
    </RecordRow>
  );
}
