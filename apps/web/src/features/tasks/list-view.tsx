import { Link } from "@tanstack/react-router";
import { Fragment, useMemo, useState } from "react";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskList, TaskListGroupHeader, TaskListRow, type TaskListRowProject } from "@otterflo/ui/components/task-list";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { Folder01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { at } from "@/lib/links";
import { FOLDED_STATUSES, groupByStatus, isOverdue, LIST_STATUSES, needsFixing, taskKey, unplacedTasks } from "./board";
import { firstName, formatDay, todayIso } from "./format";
import { NeedsFixingGroupHeader, ProblemListRow } from "./needs-fixing";
import { useNow, useTaskTeams } from "./task-bits";
import { teamIconFor } from "@/lib/teams/team-icons";
import { assigneeOf, changedFilesLabel, inReview, reviewerOf, runWaiting } from "./task-display";
import type { Approval, Project, TaskSummary } from "./types";

/**
 * The list view (W14): groups by status in order of attention, 34-high rows with fixed lanes.
 * Done and Canceled start folded. Files that never read as a task come first, under "Needs
 * fixing" (W72b); a broken task keeps its row in its last good group, with the chip.
 */
export function ListView({
  tasks,
  projects,
  loading,
  onAdd,
  lane = "folder",
}: {
  tasks: readonly TaskSummary[];
  projects: ReadonlyMap<string, Project>;
  loading?: boolean;
  onAdd?: (status: TaskStatus) => void;
  /** The project lane: a folder icon on a team's list, the team's square across teams, empty in a project. */
  lane?: "folder" | "team" | "none";
}) {
  const groups = useMemo(() => groupByStatus(tasks), [tasks]);
  const unplaced = useMemo(() => unplacedTasks(tasks), [tasks]);
  const [folded, setFolded] = useState<ReadonlySet<TaskStatus>>(FOLDED_STATUSES);
  const now = useNow();
  const visibleGroups = LIST_STATUSES.filter((status) => (groups.get(status)?.length ?? 0) > 0);

  if (loading) {
    return (
      <div className="flex flex-col gap-2 px-4 pt-3" aria-busy="true" aria-label="Loading tasks">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </div>
    );
  }

  return (
    <TaskList className="rounded-none border-0" aria-label="Tasks">
      {unplaced.length > 0 ? (
        <>
          <NeedsFixingGroupHeader count={unplaced.length} />
          {unplaced.map((task) => (
            <ListRow key={taskKey(task)} task={task} projects={projects} lane={lane} now={now} />
          ))}
        </>
      ) : null}
      {visibleGroups.map((status) => {
        const rows = groups.get(status) ?? [];
        const isFolded = folded.has(status);
        return (
          <Fragment key={status}>
            <TaskListGroupHeader
              status={status}
              count={rows.length}
              onAdd={onAdd ? () => onAdd(status) : undefined}
              className="cursor-default pr-3 pl-4 last:border-b"
              aria-expanded={!isFolded}
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("button")) return;
                setFolded((current) => {
                  const next = new Set(current);
                  if (next.has(status)) next.delete(status);
                  else next.add(status);
                  return next;
                });
              }}
            />
            {isFolded ? null : rows.map((task) => <ListRow key={taskKey(task)} task={task} projects={projects} lane={lane} now={now} />)}
          </Fragment>
        );
      })}
    </TaskList>
  );
}

/** One task row, linking to the task. Exported for My tasks, which groups its own way. */
export function ListRow({
  task,
  projects,
  lane,
  now,
  waiting,
  you,
}: {
  task: TaskSummary;
  projects: ReadonlyMap<string, Project>;
  lane: "folder" | "team" | "none";
  now: Date;
  /** The person's pending approval on this task's run (My tasks). */
  waiting?: Approval | null;
  /** The person viewing, for "Ready for your review" (My tasks). */
  you?: string;
}) {
  const { byId } = useTaskTeams();
  const changes = changedFilesLabel(task);
  const project = task.projectId ? projects.get(task.projectId) : undefined;
  const team = task.teamId ? byId.get(task.teamId) : undefined;

  let place: TaskListRowProject | null = null;
  if (lane === "folder" && project) {
    place = {
      name: project.name,
      teamColor: team?.color ?? "indigo",
      icon: <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />,
    };
  } else if (lane === "team" && (project || team)) {
    place = { name: project?.name ?? team!.name, teamColor: team?.color ?? "indigo", teamIcon: team ? teamIconFor(team) : undefined };
  }

  const reviewer = reviewerOf(task);
  const review = inReview(task)
    ? {
        label: [
          you && task.assignee?.type === "user" && task.assignee.id === you ? "Ready for your review" : `${reviewer ?? "Ready"} to review`,
          changes,
        ]
          .filter(Boolean)
          .join(" · "),
      }
    : null;

  const running = task.running
    ? {
        agentName: task.running.agentName,
        startedFor: firstName(task.running.startedFor),
        ...(waiting ? { waiting: true, label: `Waiting for you · ${waiting.title}` } : runWaiting(task) ? { waiting: true } : {}),
      }
    : null;

  // A task that needs fixing (W72b), or a file that never read as one: the chip, and a link that still opens it.
  if (needsFixing(task) || !task.id || !task.status) {
    const lanePlace = place ? (
      <>
        {place.icon ?? <TeamSquare color={place.teamColor} icon={place.teamIcon} size={12} />}
        <span className="truncate text-xs text-muted-foreground">{place.name}</span>
      </>
    ) : null;
    return <ProblemListRow task={task} now={now} place={lanePlace} />;
  }

  const today = todayIso(now);
  return (
    <TaskListRow
      render={<Link {...at.task({ id: task.id!, title: task.title })} />}
      className="px-4 last:border-b"
      title={task.title}
      taskId={task.id!}
      status={task.status!}
      priority={task.priority ?? undefined}
      due={formatDay(task.due, now)}
      overdue={isOverdue(task, today)}
      labels={task.labels}
      project={place}
      assignee={assigneeOf(task)}
      running={running}
      review={review}
    />
  );
}
