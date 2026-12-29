import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { thingName } from "@otterflo/ui/lib/thing-name";
import { cn } from "@otterflo/ui/lib/utils";
import { TryAgain } from "@/features/files/home/home-section";
import { taskKey } from "@/features/tasks/board";
import { tasksQuery, useTaskFileUpdates } from "@/features/tasks/queries";
import { workerOf } from "@/features/tasks/task-display";
import { TaskFace, useTaskLook, type TaskLook } from "@/features/tasks/task-look";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { AppCard, PictureWaits, Quiet, type InMenu } from "./app-card";
import { APPS } from "./apps";
import { tasksInShort, type TasksInShort } from "./tasks-in-short";

/** Tasks: the board of what is due this week, small. */
export function TasksCard({ inMenu }: { inMenu: InMenu }) {
  const { workspace } = useActiveWorkspace();
  // The list the pages of tasks read too. It follows the tasks' files; how an agent's run goes doesn't show here, so there is no reading on a timer.
  const { data: tasks, isError, refetch } = useQuery({ ...tasksQuery(workspace.id, {}), refetchInterval: false });
  useTaskFileUpdates(workspace.id);
  const look = useTaskLook(workspace.id, "none");
  const { reader, now } = look;
  const short = useMemo(() => tasks && tasksInShort(tasks, reader, now), [tasks, reader, now]);
  const instead = short ? (
    short.line === null ? <Quiet>{tasks?.length ? "No open tasks" : "No tasks yet"}</Quiet> : null
  ) : isError ? (
    <TryAgain onRetry={() => void refetch()}>Can't load your tasks.</TryAgain>
  ) : null;
  return (
    <AppCard
      app={APPS.tasks}
      line={short?.line}
      inMenu={inMenu}
      target={short?.target ?? at.tasks()}
      instead={instead}
      picture={short ? <Board columns={short.columns} look={look} /> : <PictureWaits />}
    />
  );
}

/** As many as one column has room for. */
const CARDS = 4;

/** A column that has no room beside the others is left out whole, the empty ones first. In narrow ones the names have the room to themselves. */
function Board({ columns, look }: { columns: TasksInShort["columns"]; look: TaskLook }) {
  // From these widths of the page on all of them fit.
  const onlyWithRoom = columns.length > 3 ? "@max-[680px]/page:hidden" : "@max-[490px]/page:hidden";
  return (
    <div className="grid min-w-0 flex-1 auto-rows-[0px] grid-cols-[repeat(auto-fit,minmax(min(124px,100%),1fr))] grid-rows-[196px] gap-x-3 overflow-hidden">
      {columns.map(({ status, tasks, count }) => (
        <div key={status} className={cn("@container/column flex min-w-0 flex-col gap-2 overflow-hidden text-xs", tasks.length === 0 && onlyWithRoom)}>
          <div className="flex h-[22px] shrink-0 items-center gap-[7px] px-0.5">
            <TaskStatusIcon status={status} className="size-3.5" />
            <span className="truncate font-medium text-foreground">{taskStatusLabels[status]}</span>
            {count ? <span className="text-muted-foreground tabular-nums">{count}</span> : null}
          </div>
          {tasks.slice(0, CARDS).map((task) => {
            const who = workerOf(task);
            return (
              <div key={taskKey(task)} className="flex h-[35px] shrink-0 items-center gap-2 rounded-[9px] border border-line-raised bg-card pr-[9px] pl-3">
                <span {...CUT} className="min-w-0 flex-1 truncate text-foreground">
                  {thingName(task.title)}
                </span>
                {who ? (
                  <span className="flex @max-[150px]/column:hidden">
                    <TaskFace who={who} look={look} />
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
