import { Link } from "@tanstack/react-router";
import { memo, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { Tag } from "@otterflo/ui/components/tag";
import { TaskCard } from "@otterflo/ui/components/task-card";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { ItemIcon } from "@/features/icons";
import { at } from "@/lib/links";
import { needsFixing } from "./board";
import { CardPicture } from "./card-picture";
import { timeAgo } from "./format";
import { FixTask, missingLabel, NEEDS_FIXING, TaskLink, unplacedTitle } from "./needs-fixing";
import { dueOf, isWorking, nameOnCard, tagOf, workerOf } from "./task-display";
import { placeOf, TaskFace, tipOf, type TaskLook } from "./task-look";
import type { TaskSummary } from "./types";
import { TasksIcon } from "./work-icons";

export interface BoardCardProps {
  task: TaskSummary;
  look: TaskLook;
  selected?: boolean;
  /** The ring: this is what the message box is about. */
  pointed?: boolean;
  /** It is on its way somewhere: its old place shows it faintly. */
  dragged?: boolean;
  /** Someone who can't change the task can't move it. */
  movable?: boolean;
  onAsk?: (task: TaskSummary) => void;
  onClick?: (event: MouseEvent, task: TaskSummary) => void;
  onKeyDown?: (event: KeyboardEvent, task: TaskSummary) => void;
  onDragStart?: (event: DragEvent, task: TaskSummary) => void;
  onDragEnd?: () => void;
}

/**
 * One task on a board. Its card is one link, and "Ask about this" lies beside it, over the icon at its
 * end. A task whose file doesn't read keeps its column and its last good title, and stays where it is
 * until it's fixed.
 */
export const BoardCard = memo(function BoardCard({ task, look, selected, pointed, dragged, movable, onAsk, onClick, onKeyDown, onDragStart, onDragEnd }: BoardCardProps) {
  const broken = needsFixing(task);
  const who = workerOf(task);
  const canMove = Boolean(movable && !broken);
  return (
    <div className={cn(askable, "rounded-xl")}>
      <TaskCard
        data-task-card={task.id}
        title={task.title}
        icon={task.icon ? <ItemIcon icon={task.icon} size="xs" fallback={null} /> : undefined}
        working={!broken && isWorking(task)}
        urgent={task.priority === "urgent"}
        tag={broken ? NEEDS_FIXING : tagOf(task, look.reader)}
        picture={task.design || task.designs?.length ? <CardPicture task={task} /> : null}
        who={who && { face: <TaskFace who={who} look={look} />, name: nameOnCard(who) }}
        due={dueOf(task, look.now)}
        place={placeOf(task, look)?.icon}
        done={task.status === "done"}
        selected={selected}
        pointed={pointed}
        tip={tipOf(task, look)}
        onClick={onClick && ((event) => onClick(event, task))}
        onKeyDown={onKeyDown && ((event) => onKeyDown(event, task))}
        render={
          broken ? (
            <TaskLink task={task} draggable={false} />
          ) : (
            <Link {...at.task({ id: task.id!, title: task.title })} draggable={canMove} onDragStart={canMove && onDragStart ? (event) => onDragStart(event, task) : undefined} onDragEnd={onDragEnd} />
          )
        }
        className={cn("transition-opacity", canMove && "active:cursor-grabbing", dragged && "opacity-40")}
      />
      {onAsk && !dragged ? <AskButton onAsk={() => onAsk(task)} className="top-auto right-[7px] bottom-[9px]" /> : null}
    </div>
  );
});

/** A file that never read as a task. All of the card opens it, and "Fix with agent" lies over that link. */
export function UnplacedCard({ task, look, pointed, onAsk }: Pick<BoardCardProps, "task" | "look" | "pointed" | "onAsk">) {
  return (
    <div
      data-slot="task-card"
      className={cn(
        askable,
        "flex min-w-0 flex-col gap-2 rounded-xl border border-line-raised bg-card px-3 pt-3 pb-[11px] hover:border-border-focus has-[a:focus-visible]:border-border-focus has-[a:focus-visible]:bg-accent",
        pointed && pointedRing,
      )}
    >
      <TaskLink task={task} draggable={false} className="flex min-w-0 items-start gap-2 outline-none after:absolute after:inset-0 after:rounded-xl after:content-['']">
        <TasksIcon className="mt-[3px] size-3.5 shrink-0" />
        <span {...CUT} className="line-clamp-2 min-w-0 flex-1 text-sm font-medium wrap-anywhere text-foreground">
          {unplacedTitle(task)}
        </span>
      </TaskLink>
      <span className="flex flex-wrap items-center gap-1.5">
        <Tag tone={NEEDS_FIXING.tone}>{NEEDS_FIXING.text}</Tag>
        <FixTask task={task} className="relative z-10 -my-0.5" />
      </span>
      <span className="min-h-5 truncate text-[12px] leading-5 text-muted-foreground">{[missingLabel(task), timeAgo(task.updatedAt, look.now)].filter(Boolean).join(" · ")}</span>
      {onAsk ? <AskButton onAsk={() => onAsk(task)} className="top-auto right-[7px] bottom-[9px]" /> : null}
    </div>
  );
}
