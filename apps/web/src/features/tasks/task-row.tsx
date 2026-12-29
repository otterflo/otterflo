import { memo, type KeyboardEvent, type MouseEvent } from "react";
import { ListRow } from "@otterflo/ui/components/list-row";
import { Tag } from "@otterflo/ui/components/tag";
import { PickedMark } from "@otterflo/ui/components/task-card";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { taskPriorityLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { needsFixing } from "./board";
import { timeAgo } from "./format";
import { missingLabel, NEEDS_FIXING, TaskLink, unplacedTitle } from "./needs-fixing";
import { changedFilesLabel, dueOf, isWorking, tagOf, workerOf } from "./task-display";
import { placeOf, TaskFace, whoInFull, type TaskLook } from "./task-look";
import type { TaskSummary } from "./types";
import { TasksIcon } from "./work-icons";

/** Labels past this many are a number in a row, and whole in its tooltip. */
const LABELS_SHOWN = 3;

const NO_DATE = "\u00a0";

export interface TaskRowProps {
  task: TaskSummary;
  look: TaskLook;
  selected?: boolean;
  pointed?: boolean;
  onAsk?: (task: TaskSummary) => void;
  onClick?: (event: MouseEvent, task: TaskSummary) => void;
  onKeyDown?: (event: KeyboardEvent, task: TaskSummary) => void;
}

/**
 * One task in a list. It says more than a card: the whole name of whoever has it, its ID, priority and
 * labels, what its agent asks for, how many files that agent changed. A row off the screen isn't drawn, so
 * a list of thousands scrolls as well as a short one.
 */
export const TaskRow = memo(function TaskRow({ task, look, selected = false, pointed, onAsk, onClick, onKeyDown }: TaskRowProps) {
  const unplaced = !task.id || !task.status;
  const broken = unplaced || needsFixing(task);
  const who = workerOf(task);
  const due = dueOf(task, look.now);
  const tag = broken ? NEEDS_FIXING : tagOf(task, look.reader);
  const place = placeOf(task, look);
  const project = look.place === "team" && task.projectId ? look.projects.get(task.projectId)?.name : null;
  const working = !broken && isWorking(task);
  const whose = whoInFull(task) ?? (unplaced ? null : "No one");
  return (
    // As wide as the ground under a row, which would be cut off at the box otherwise.
    <div role="listitem" className="-mx-2 px-2 [contain-intrinsic-block-size:auto_54px] [content-visibility:auto]">
      <ListRow
        data-selected={selected ? "" : undefined}
        picture={selected ? <PickedMark /> : who ? <TaskFace who={who} look={look} size={28} /> : unplaced ? <TasksIcon className="size-5" /> : <NobodyHere />}
        working={!selected && working ? `${whoInFull(task)} is working on this` : false}
        title={unplaced ? unplacedTitle(task) : task.title}
        icon={task.status && task.id ? <TaskStatusIcon status={task.status} label className="size-3.5" /> : undefined}
        note={[
          task.id ? look.reader.asks?.get(task.id)?.title : null,
          unplaced ? missingLabel(task) : null,
          // On a phone the tag needs the name's room, and the face says it too.
          tag && whose ? <span data-wide="">{whose}</span> : whose,
          task.id ? <span data-whole="">{task.id}</span> : null,
          task.priority && task.priority !== "none" ? (
            <span className="inline-flex items-center gap-1 align-top">
              <TaskPriorityIcon priority={task.priority} className="size-3.5" />
              {taskPriorityLabels[task.priority]}
            </span>
          ) : null,
          task.labels.length > 0 ? <span title={task.labels.join(", ")}>{labelsText(task.labels)}</span> : null,
          project,
          changedFilesLabel(task),
        ]}
        tags={tag ? <Tag tone={tag.tone} title={tag.title}>{tag.text}</Tag> : null}
        place={place ?? undefined}
        // Its place stays without a date, so the folders of a list stand under each other.
        time={(unplaced ? timeAgo(task.updatedAt, look.now) : due?.text) || NO_DATE}
        pointed={pointed}
        onAsk={onAsk && (() => onAsk(task))}
        render={<TaskLink task={task} ownIcon onClick={onClick && ((event) => onClick(event, task))} onKeyDown={onKeyDown && ((event) => onKeyDown(event, task))} />}
        className={cn(
          selected && "[--row:var(--selected)] hover:[--row:var(--selected-hover)] has-[:focus-visible]:[--row:var(--selected-hover)]",
          (task.status === "done" || task.status === "canceled") && "[&_[data-slot=row-control]]:text-muted-foreground",
          due?.tone === "late" && "[&_[data-slot=row-time]]:text-destructive",
          due?.tone === "today" && "[&_[data-slot=row-time]]:text-foreground",
        )}
      />
    </div>
  );
});

/** "research, launch", and "research, launch, q1 +4" when there are many. */
const labelsText = (labels: readonly string[]) => `${labels.slice(0, LABELS_SHOWN).join(", ")}${labels.length > LABELS_SHOWN ? ` +${labels.length - LABELS_SHOWN}` : ""}`;

/** Where a face would be, for a task nobody has. */
const NobodyHere = () => <span className="size-7 rounded-full border border-dashed border-border-focus" />;
