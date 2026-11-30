import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState, type DragEvent } from "react";
import { BoardColumn } from "@otterflo/ui/components/task-board";
import { TaskCard } from "@otterflo/ui/components/task-card";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { BOARD_STATUSES, groupByStatus, needsFixing, planDrop, taskKey, unplacedTasks } from "./board";
import { formatDay } from "./format";
import { BrokenTaskCard, NeedsFixingColumn, UnplacedCard } from "./needs-fixing";
import { useMoveTask } from "./queries";
import { useNow } from "./task-bits";
import { assigneeOf, changedFilesLabel, inReview, reviewerOf, runningOf } from "./task-display";
import type { TaskSummary } from "./types";

const TASK_DRAG_TYPE = "application/x-otterflo-task";

/** Done columns show this many cards, then "N more". */
const DONE_VISIBLE = 6;

interface DropTarget {
  status: TaskStatus;
  /** Where the card goes among the column's other cards. */
  index: number;
}

/**
 * The team board (W13): a column per status. Cards drag between and within columns; a drop sends
 * the new rank (and status) with the version the card was based on. A running agent shows the
 * orange strip, a task waiting for review the indigo one. A task file that doesn't read cleanly
 * never leaves the board (W72a): it keeps its last good column with a "Needs fixing" chip, or
 * waits in the "Needs fixing" column first when it never read as a task.
 */
export function BoardView({
  tasks,
  loading,
  onAdd,
}: {
  tasks: readonly TaskSummary[];
  loading?: boolean;
  onAdd: (status: TaskStatus) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const move = useMoveTask(workspace.id);
  const groups = useMemo(() => groupByStatus(tasks), [tasks]);
  const unplaced = useMemo(() => unplacedTasks(tasks), [tasks]);
  const [dragging, setDragging] = useState<TaskSummary | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const columns = useRef(new Map<TaskStatus, HTMLElement>());
  const now = useNow();

  /** The drop position under the pointer: before the first card whose middle is below it. */
  function indexAt(status: TaskStatus, clientY: number): number {
    const column = columns.current.get(status);
    const cards = Array.from(column?.querySelectorAll<HTMLElement>("[data-task-card]") ?? []).filter(
      (card) => card.dataset.taskCard !== dragging?.id,
    );
    for (let index = 0; index < cards.length; index++) {
      const rect = cards[index]!.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return index;
    }
    return cards.length;
  }

  function onDragOver(event: DragEvent, status: TaskStatus) {
    if (!dragging || !event.dataTransfer.types.includes(TASK_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const index = indexAt(status, event.clientY);
    if (target?.status !== status || target.index !== index) setTarget({ status, index });
  }

  function onDrop(event: DragEvent, status: TaskStatus) {
    if (!dragging) return;
    event.preventDefault();
    const task = dragging;
    const index = target?.status === status ? target.index : indexAt(status, event.clientY);
    end();
    const plan = planDrop(groups.get(status) ?? [], task, status, index);
    if (plan) move.mutate({ task, plan });
  }

  function end() {
    setDragging(null);
    setTarget(null);
  }

  return (
    <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto p-3" aria-busy={loading || undefined}>
      {!loading && unplaced.length > 0 ? (
        <NeedsFixingColumn count={unplaced.length}>
          {unplaced.map((task) => (
            <UnplacedCard key={taskKey(task)} task={task} now={now} />
          ))}
        </NeedsFixingColumn>
      ) : null}
      {BOARD_STATUSES.map((status) => {
        const all = groups.get(status) ?? [];
        const visible = status === "done" && !showAllDone ? all.slice(0, DONE_VISIBLE) : all;
        const hidden = all.length - visible.length;
        let position = 0;
        return (
          <BoardColumn
            key={status}
            ref={(element: HTMLElement | null) => {
              if (element) columns.current.set(status, element);
              else columns.current.delete(status);
            }}
            status={status}
            count={loading ? undefined : all.length}
            onAdd={() => onAdd(status)}
            className={cn(
              // Six columns fit at 1440 when "Needs fixing" shows (W72a).
              "w-auto flex-1 basis-0 overflow-y-auto transition-colors",
              unplaced.length > 0 && !loading ? "min-w-[172px]" : "min-w-[196px]",
              target?.status === status && "border-border-focus/50",
            )}
            footer={
              hidden > 0 ? (
                <button type="button" className="rounded-sm px-1.5 outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground" onClick={() => setShowAllDone(true)}>
                  {hidden} more
                </button>
              ) : status === "done" && showAllDone && all.length > DONE_VISIBLE ? (
                <button type="button" className="rounded-sm px-1.5 outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground" onClick={() => setShowAllDone(false)}>
                  Show fewer
                </button>
              ) : undefined
            }
            onDragOver={(event) => onDragOver(event, status)}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null) && target?.status === status) setTarget(null);
            }}
            onDrop={(event) => onDrop(event, status)}
          >
            {loading ? (
              <>
                <Skeleton className="h-[62px] rounded-xl" />
                <Skeleton className="h-[62px] rounded-xl" />
              </>
            ) : null}
            {visible.map((task) => {
              const isDragged = task.id === dragging?.id;
              const indicator = !isDragged && target?.status === status && target.index === position;
              if (!isDragged) position += 1;
              if (needsFixing(task)) {
                // A broken task can't be dragged: its status can't be changed until it's fixed.
                return (
                  <div key={taskKey(task)} className="contents">
                    {indicator ? <DropLine /> : null}
                    <BrokenTaskCard task={task} now={now} />
                  </div>
                );
              }
              return (
                <div key={taskKey(task)} className="contents">
                  {indicator ? <DropLine /> : null}
                  <BoardCard
                    task={task}
                    now={now}
                    dragged={isDragged}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(TASK_DRAG_TYPE, task.id!);
                      event.dataTransfer.effectAllowed = "move";
                      setDragging(task);
                    }}
                    onDragEnd={end}
                  />
                </div>
              );
            })}
            {target?.status === status && target.index === position ? <DropLine /> : null}
          </BoardColumn>
        );
      })}
    </div>
  );
}

/** Where a dragged card will land: a 2px indigo line that takes no room. */
function DropLine() {
  return <div aria-hidden className="pointer-events-none -my-1 h-0.5 shrink-0 rounded-full bg-primary" />;
}

function BoardCard({
  task,
  now,
  dragged,
  onDragStart,
  onDragEnd,
}: {
  task: TaskSummary;
  now: Date;
  dragged: boolean;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
}) {
  const review = inReview(task);
  const changes = changedFilesLabel(task);
  return (
    <TaskCard
      data-task-card={task.id}
      render={<Link {...at.task({ id: task.id!, title: task.title })} draggable onDragStart={onDragStart} onDragEnd={onDragEnd} />}
      title={task.title}
      taskId={task.id!}
      status={task.status ?? undefined}
      priority={task.priority ?? undefined}
      due={formatDay(task.due, now)}
      labels={task.labels}
      assignee={assigneeOf(task)}
      running={runningOf(task, now)}
      review={review ? { reviewer: reviewerOf(task) ?? "Ready", changes } : null}
      className={cn("shrink-0 cursor-grab transition-opacity hover:border-foreground/20 active:cursor-grabbing", dragged && "opacity-40")}
    />
  );
}
