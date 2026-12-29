import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Board, BoardColumn, HEADING_BUTTON } from "@otterflo/ui/components/task-board";
import { Alert02Icon, HugeiconsIcon, MoreHorizontalIcon, PlayIcon } from "@otterflo/ui/lib/icons";
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { MAX_TASK_RUNS } from "./batch-runs";
import { BOARD_STATUSES, groupByStatus, planDrop, planStatus, taskKey, unplacedTasks } from "./board";
import { BoardCard, UnplacedCard } from "./board-card";
import { countText } from "./counts";
import { FoldedColumn, foldedAt, isFoldable, useOpenColumns, type FoldedStatus, type OpenColumns } from "./folded-column";
import { useEscape } from "./page-keys";
import type { PointedTask } from "./pointing";
import { useMoveTask } from "./queries";
import { runnableIds } from "./selection";
import { useSeveral } from "./several";
import type { TaskLook } from "./task-look";
import type { TaskSummary } from "./types";

const TASK_DRAG_TYPE = "application/x-otterflo-task";

/** How many cards a column shows at first, and how many more each time someone asks. */
const FIRST: Record<"done" | "others", number> = { done: 6, others: 50 };
const MORE = 200;

/** Where a dragged card would land. Without an `index` it has no place of its own there: the column alone lights up. */
interface DropTarget {
  status: TaskStatus;
  index?: number;
}

export interface TaskBoardProps {
  /** Everything the page shows now, the finished ones too. */
  tasks: readonly TaskSummary[];
  look: TaskLook;
  loading?: boolean;
  /** Left out for someone who may add none here. */
  onAdd?: (status: TaskStatus) => void;
  canChange: (task: TaskSummary) => boolean;
  /** Where agents started here work: the team's or project's name. The workspace's by default. */
  scopeName?: string;
  /** In the order the tasks come in, by due date: a card can change its column, but a place in one means nothing. */
  byDue?: boolean;
  /** The list of tasks was cut: these numbers have more behind them. */
  cut?: { done: boolean; open: boolean };
  pointed: PointedTask;
  /** The element that scrolls. */
  scroller: RefObject<HTMLDivElement | null>;
}

/** The columns that show: always the three of work under way, and Backlog and Done when they are open. */
export function columnsShown(open: OpenColumns, { byDue, backlog }: { byDue: boolean; backlog: number }): TaskStatus[] {
  // What is due this week and still in the backlog counts there, so it shows without a click.
  const isOpen = (status: FoldedStatus) => open[status] ?? (status === "backlog" && byDue && backlog > 0);
  return BOARD_STATUSES.filter((status) => !isFoldable(status) || isOpen(status));
}

/**
 * Tasks by status, as columns. Cards drag between them and, where a column has its own order, within one;
 * a drop sends the new status and place with the version the card was based on. Backlog and Done are a
 * quiet line at the foot of a column until they are opened, and take drops there too. A file that never
 * read as a task waits in a first column of its own.
 */
export function BoardView({ tasks, look, loading = false, onAdd, canChange, scopeName, byDue = false, cut, pointed, scroller }: TaskBoardProps) {
  const { workspace } = useActiveWorkspace();
  const move = useMoveTask(workspace.id);
  const groups = useMemo(() => groupByStatus(tasks, byDue ? "as given" : "board"), [tasks, byDue]);
  const unplaced = useMemo(() => unplacedTasks(tasks), [tasks]);
  const [open, setOpen] = useOpenColumns(workspace.id, byDue ? "due" : "all");
  const backlog = groups.get("backlog")!.length;
  const columns = useMemo(() => columnsShown(open, { byDue, backlog }), [open, byDue, backlog]);
  const [more, setMore] = useState<Partial<Record<TaskStatus, number>>>({});
  const shown = useMemo(
    () => columns.map((status) => groups.get(status)!.slice(0, (status === "done" ? FIRST.done : FIRST.others) + (more[status] ?? 0))),
    [columns, groups, more],
  );
  const several = useSeveral(shown, canChange, scopeName);
  useEscape(scroller, [several.clear, pointed.clear]);

  const elements = useRef(new Map<TaskStatus, HTMLElement>());
  // What was pressed is gone: a line became a column, or a column a line. The column comes into view, and the keyboard goes on from there.
  const turned = useRef<FoldedStatus | null>(null);
  const turn = (status: FoldedStatus, next: boolean) => {
    turned.current = status;
    setOpen(status, next);
  };
  useEffect(() => {
    const status = turned.current;
    turned.current = null;
    if (!status) return;
    const column = elements.current.get(status);
    if (column && scroller.current) bringIntoView(scroller.current, column);
    const press = column?.querySelector<HTMLElement>("[data-slot=close-column]") ?? scroller.current?.querySelector<HTMLElement>(`[data-slot=fold-row][data-status=${status}] [data-slot=row-control]`);
    press?.focus({ preventScroll: true });
  }, [columns, scroller]);

  const [dragging, setDragging] = useState<TaskSummary | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const onDragStart = useCallback((event: DragEvent, task: TaskSummary) => {
    event.dataTransfer.setData(TASK_DRAG_TYPE, task.id!);
    event.dataTransfer.effectAllowed = "move";
    setDragging(task);
  }, []);
  const end = useCallback(() => {
    setDragging(null);
    setTarget(null);
  }, []);
  // After the next frame: by then a dropped card stands at its new place, and never whole at its old one again.
  const onDragEnd = useCallback(() => requestAnimationFrame(end), [end]);
  // A card that leaves the page while it is held (a filter, someone deleted it) never says that the drag ended.
  const held = dragging !== null && tasks.some((task) => task.id === dragging.id);
  useEffect(() => {
    if (dragging && !held) end();
  }, [dragging, held, end]);

  /** The place under the pointer: before the first card whose middle is below it. */
  function indexAt(status: TaskStatus, clientY: number): number {
    const cards = Array.from(elements.current.get(status)?.querySelectorAll<HTMLElement>("[data-task-card]") ?? []).filter((card) => card.dataset.taskCard !== dragging?.id);
    const below = cards.findIndex((card) => {
      const rect = card.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    });
    return below < 0 ? cards.length : below;
  }

  function onOver(event: DragEvent, status: TaskStatus, folded = false) {
    if (!dragging || !event.dataTransfer.types.includes(TASK_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const index = byDue ? undefined : folded ? 0 : indexAt(status, event.clientY);
    if (target?.status !== status || target.index !== index) setTarget({ status, index });
  }

  function onLeave(status: TaskStatus) {
    if (target?.status === status) setTarget(null);
  }

  function onDrop(event: DragEvent, status: TaskStatus, folded = false) {
    if (!dragging) return;
    event.preventDefault();
    const plan = byDue ? planStatus(dragging, status) : planDrop(groups.get(status)!, dragging, status, folded ? 0 : (target?.index ?? indexAt(status, event.clientY)));
    setTarget(null);
    if (plan) move.mutate({ task: dragging, plan });
    // A card that changes its column is drawn anew there, and the old one may be gone before it says so itself.
    onDragEnd();
  }

  const foldedRow = (column: TaskStatus) => {
    const status = foldedAt(column);
    if (!status || columns.includes(status) || loading) return null;
    const count = groups.get(status)!.length;
    // Empty, it is only there for a card that is held.
    if (count === 0 && !dragging) return null;
    return (
      <FoldedColumn
        status={status}
        count={count > 0 ? countText(count, status === "done" && cut?.done) : undefined}
        over={target?.status === status}
        onOpen={() => turn(status, true)}
        onOver={(event) => onOver(event, status, true)}
        onLeave={() => onLeave(status)}
        onDrop={(event) => onDrop(event, status, true)}
      />
    );
  };

  return (
    <>
      <Board ref={scroller} aria-busy={loading || undefined}>
        {!loading && unplaced.length > 0 ? (
          <BoardColumn title="Needs fixing" mark={<HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="text-destructive" />} count={unplaced.length}>
            {unplaced.map((task) => (
              <UnplacedCard key={taskKey(task)} task={task} look={look} pointed={pointed.key === taskKey(task)} onAsk={pointed.ask} />
            ))}
          </BoardColumn>
        ) : null}
        {columns.map((status, at) => {
          const all = groups.get(status)!;
          const cards = shown[at]!;
          const line = target?.status === status ? target.index : undefined;
          const others = cards.filter((task) => task.id !== dragging?.id);
          const runnable = all.filter(canChange);
          return (
            <BoardColumn
              key={status}
              ref={(element: HTMLElement | null) => {
                if (element) elements.current.set(status, element);
                else elements.current.delete(status);
              }}
              status={status}
              count={loading ? undefined : countText(all.length, status === "done" ? cut?.done : cut?.open)}
              lit={target?.status === status}
              onAdd={onAdd && (() => onAdd(status))}
              onClose={isFoldable(status) ? () => turn(status, false) : undefined}
              actions={loading || status === "done" || (all.length > 0 && runnable.length === 0) ? null : <ColumnMenu status={status} runnable={runnableIds(runnable).length} onRunAll={() => several.runAll(all)} />}
              onDragOver={(event) => onOver(event, status)}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onLeave(status);
              }}
              onDrop={(event) => onDrop(event, status)}
            >
              {loading ? <LoadingCards /> : null}
              {cards.map((task) => (
                <div key={taskKey(task)} className="contents">
                  {line !== undefined && others[line] === task ? <DropLine /> : null}
                  <BoardCard
                    task={task}
                    look={look}
                    selected={several.isSelected(task.id!)}
                    pointed={pointed.key === taskKey(task)}
                    dragged={task.id === dragging?.id}
                    movable={canChange(task)}
                    onAsk={pointed.ask}
                    onClick={several.onClick}
                    onKeyDown={several.onKeyDown}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                  />
                </div>
              ))}
              {line !== undefined && line >= others.length ? <DropLine /> : null}
              {all.length > cards.length ? (
                <QuietButton onClick={() => setMore((now) => ({ ...now, [status]: (now[status] ?? 0) + MORE }))}>{(all.length - cards.length).toLocaleString("en-US")} more</QuietButton>
              ) : status === "done" && all.length > FIRST.done ? (
                <QuietButton onClick={() => setMore((now) => ({ ...now, done: 0 }))}>Show fewer</QuietButton>
              ) : null}
              {foldedRow(status)}
            </BoardColumn>
          );
        })}
      </Board>
      {several.bar}
    </>
  );
}

/** Moves the board sideways until all of a column shows, with the page's margin beside it. */
function bringIntoView(board: HTMLElement, column: HTMLElement) {
  const margin = 24;
  const view = board.getBoundingClientRect();
  const { left, right } = column.getBoundingClientRect();
  const by = left < view.left + margin ? left - view.left - margin : Math.max(0, right - view.right + margin);
  const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (by !== 0) board.scrollBy({ left: by, behavior: still ? "instant" : "smooth" });
}

/** A column's ··· menu: an agent on each of its tasks that has none. */
export function ColumnMenu({ status, runnable, onRunAll }: { status: TaskStatus; runnable: number; onRunAll: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<button type="button" aria-label={`${taskStatusLabels[status]}: more`} title="More" className={HEADING_BUTTON} />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1} className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem disabled={runnable === 0} onClick={onRunAll}>
          <HugeiconsIcon icon={PlayIcon} strokeWidth={1.5} />
          {runnable === 0 ? "Nothing here to run" : runnable > MAX_TASK_RUNS ? `Run the first ${MAX_TASK_RUNS} of ${runnable}` : `Run all ${runnable}`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Where a dragged card will land: a line in the middle between two cards, which takes no room. */
const DropLine = () => <div aria-hidden className="pointer-events-none z-30 -my-1.5 h-0.5 shrink-0 rounded-full bg-link" />;

const LoadingCards = () => (
  <>
    <Skeleton className="h-[73px] shrink-0 rounded-xl" />
    <Skeleton className="h-[73px] shrink-0 rounded-xl" />
    <Skeleton className="h-[73px] shrink-0 rounded-xl" />
  </>
);

function QuietButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="h-7 shrink-0 self-start rounded-md px-1.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground pointer-coarse:h-11">
      {children}
    </button>
  );
}
