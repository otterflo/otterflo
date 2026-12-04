import { Link } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import { Badge } from "@otterflo/ui/components/badge";
import { TaskAssigneeMark } from "@otterflo/ui/components/task-card";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Alert02Icon, File02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn } from "@/lib/links";
import { displayNameOfPath, pageStem } from "@/features/files/display-name";
import { useCanWrite } from "@/features/files/use-teams";
import { FixWithAgent } from "@/features/fixes/fix-with-agent";
import { formatDay, timeAgo } from "./format";
import { assigneeOf } from "./task-display";
import { useOpenTaskFile, useTaskNode } from "./task-files";
import type { TaskSummary } from "./types";

/*
 * W72a, W72b: a task file that doesn't read cleanly never leaves the board or the list. With an
 * ID and a status (read now or kept from its last good version) it stays in its column with its
 * last good title and a "Needs fixing" chip; without them it waits in the "Needs fixing" group at
 * the start. These mirror the task card and the list row (Paper board 07) with the chip added.
 */

/** The small yellow chip on a card or row whose file needs fixing. */
export function NeedsFixingChip({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex h-[18px] shrink-0 items-center gap-[5px] self-start rounded-sm bg-warning/10 pr-1.5 pl-[5px] text-2xs font-medium whitespace-nowrap text-warning",
        className,
      )}
    >
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2.25} aria-hidden className="size-[11px]" />
      Needs fixing
    </span>
  );
}

/** "No properties", "No status" or "No ID": what keeps a file out of the columns. */
export function missingLabel(task: Pick<TaskSummary, "id" | "status">): string {
  if (!task.id && !task.status) return "No properties";
  return task.id ? "No status" : "No ID";
}

/** The name a file in the "Needs fixing" group shows: its title (from its file name), without ".md". */
export function unplacedTitle(task: Pick<TaskSummary, "title" | "path">): string {
  return task.title?.trim() || pageStem(displayNameOfPath(task.path));
}

type ProblemLinkProps = Omit<ComponentProps<"a">, "href"> & { task: TaskSummary; children: ReactNode };

/** Where a broken task opens: its task page with an ID, else the file in Files (W71's view, with the banner). */
function ProblemLink({ task, className, children, ...props }: ProblemLinkProps) {
  if (task.id) {
    return (
      <Link {...at.task({ id: task.id, title: task.title })} className={className} {...props}>
        {children}
      </Link>
    );
  }
  return (
    <FileLink task={task} className={className} {...props}>
      {children}
    </FileLink>
  );
}

function FileLink({ task, className, children, ...props }: ProblemLinkProps) {
  const openFile = useOpenTaskFile();
  const { workspace } = useActiveWorkspace();
  return (
    <a
      href={task.nodeId ? pathIn(workspace.slug, at.file({ id: task.nodeId, name: task.path.split("/").pop() })) : undefined}
      className={className}
      onClick={(event) => {
        event.preventDefault();
        openFile(task);
      }}
      {...props}
    >
      {children}
    </a>
  );
}

const cardClass =
  "group/task-card flex shrink-0 flex-col gap-1 overflow-hidden rounded-xl border border-foreground/10 bg-card px-3 pt-2.5 pb-3 text-left text-card-foreground outline-none transition-opacity hover:border-foreground/20 focus-visible:border-border-focus";

/** W72a: a card in its column, showing its last good title, with the chip. */
export function BrokenTaskCard({ task, now }: { task: TaskSummary; now: Date }) {
  const meta = [task.id, formatDay(task.due, now)].filter(Boolean).join(" · ");
  return (
    <ProblemLink task={task} className={cardClass} data-task-card={task.id ?? undefined}>
      <span className="flex items-start gap-2">
        <span className={cn("min-w-0 flex-1 text-sm font-medium", task.status === "done" ? "text-muted-foreground" : "text-foreground")}>{task.title}</span>
        <span className="flex h-[18px] w-5 shrink-0 items-center justify-center">
          <TaskAssigneeMark assignee={assigneeOf(task)} />
        </span>
      </span>
      <span className="flex min-h-[18px] flex-wrap items-center gap-1.5">
        <span className="text-xs whitespace-nowrap text-muted-foreground">{meta}</span>
        {task.labels.map((label) => (
          <Badge key={label} variant="outline">
            {label}
          </Badge>
        ))}
      </span>
      <NeedsFixingChip />
    </ProblemLink>
  );
}

/**
 * W72a: a file in the "Needs fixing" column, which never read as a task. The whole card opens it;
 * Fix with agent sits above the link, beside the chip (contracts/agent-runs.md, "Fix with agent").
 */
export function UnplacedCard({ task, now }: { task: TaskSummary; now: Date }) {
  return (
    <div className={cn(cardClass, "relative has-[a:focus-visible]:border-border-focus")}>
      <ProblemLink task={task} className="flex flex-col gap-1 outline-none after:absolute after:inset-0 after:rounded-xl after:content-['']">
        <span className="flex items-center gap-1.5">
          <HugeiconsIcon icon={File02Icon} strokeWidth={1.5} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{unplacedTitle(task)}</span>
        </span>
        <span className="text-xs text-muted-foreground">{[missingLabel(task), timeAgo(task.updatedAt, now)].filter(Boolean).join(" · ")}</span>
      </ProblemLink>
      <span className="flex flex-wrap items-center gap-1.5">
        <NeedsFixingChip className="self-center" />
        <CardFix task={task} />
      </span>
    </div>
  );
}

/** Fix with agent on a card: small, above the card's link, for someone who can change the file. */
function CardFix({ task }: { task: TaskSummary }) {
  const node = useTaskNode(task);
  const canWrite = useCanWrite();
  return (
    <FixWithAgent
      path={task.path}
      problem={task.error}
      canWrite={node ? canWrite(node.rootId) : true}
      variant="ghost"
      size="sm"
      className="relative z-10 -my-0.5"
    />
  );
}

/** W72a: the "Needs fixing" column, first on the board, with no "+". */
export function NeedsFixingColumn({ count, children }: { count: number; children: ReactNode }) {
  return (
    <section
      aria-label="Needs fixing"
      className="flex w-auto min-w-[172px] flex-1 basis-0 flex-col gap-1.5 overflow-y-auto rounded-xl border border-border bg-sidebar px-1.5 pt-0.5 pb-1.5"
    >
      <div className="flex h-8 shrink-0 items-center gap-1.5 pl-1.5">
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-warning" />
        <span className="text-sm font-semibold whitespace-nowrap text-foreground">Needs fixing</span>
        <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
      </div>
      {children}
    </section>
  );
}

/** W72b: the "Needs fixing" group header, first in the list. */
export function NeedsFixingGroupHeader({ count }: { count: number }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-sidebar pr-3 pl-4">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-warning" />
      <span className="text-sm font-semibold whitespace-nowrap text-foreground">Needs fixing</span>
      <span className="min-w-0 flex-1 text-sm text-muted-foreground tabular-nums">{count}</span>
    </div>
  );
}

/**
 * W72b: a row for a task that needs fixing, in the list row's lanes (status, ID, title, place,
 * flag, date, assignee): in its status group with its last good values, or in the group first.
 */
export function ProblemListRow({
  task,
  now,
  place,
}: {
  task: TaskSummary;
  now: Date;
  /** The project lane, as the list draws it. */
  place?: ReactNode;
}) {
  const unplaced = !task.id || !task.status;
  const assignee = assigneeOf(task);
  return (
    <ProblemLink
      task={task}
      role="listitem"
      className="group/task-row flex h-[34px] shrink-0 items-center gap-2.5 border-b border-border px-4 text-left transition-colors outline-none hover:bg-accent focus-visible:bg-accent"
    >
      <span className="flex w-4 shrink-0 justify-center">
        {task.status && task.id ? (
          <TaskStatusIcon status={task.status} label className="size-3.5" />
        ) : (
          <HugeiconsIcon icon={File02Icon} strokeWidth={1.5} aria-hidden className="size-3.5 text-muted-foreground" />
        )}
      </span>
      <span className="w-[52px] shrink-0 truncate text-xs text-muted-foreground">{task.id ?? "—"}</span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="truncate text-sm font-medium text-foreground">{unplaced ? unplacedTitle(task) : task.title}</span>
        <NeedsFixingChip className="self-center" />
        {unplaced ? <span className="truncate text-xs text-muted-foreground">{missingLabel(task)}</span> : null}
        {!unplaced
          ? task.labels.map((label) => (
              <Badge key={label} variant="outline" className="bg-background">
                {label}
              </Badge>
            ))
          : null}
      </span>
      <span className="flex w-[132px] shrink-0 items-center gap-1.5">{place}</span>
      <span className="flex size-3.5 shrink-0" />
      <span className="flex w-16 shrink-0 items-center justify-end text-xs whitespace-nowrap text-muted-foreground">
        {unplaced ? timeAgo(task.updatedAt, now) : formatDay(task.due, now)}
      </span>
      <span className="flex size-5 shrink-0 items-center justify-center">
        {assignee ? (
          <TaskAssigneeMark assignee={assignee} />
        ) : (
          <span aria-label="No assignee" className="size-5 rounded-full border border-dashed border-border-focus" />
        )}
      </span>
    </ProblemLink>
  );
}
