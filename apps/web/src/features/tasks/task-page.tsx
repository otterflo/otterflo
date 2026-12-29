import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { cn } from "@otterflo/ui/lib/utils";
import { usePageAbout } from "@/features/chats/beside/about";
import { MissingPage } from "@/features/empty/missing-page";
import { FileTop, type Places } from "@/features/files/editor/file-bar";
import type { FileMenuEntry } from "@/features/files/editor/file-menu";
import { FilePage } from "@/features/files/editor/file-page";
import { FileIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { keepFileInHome } from "@/features/home/home-keeps";
import { ItemIcon } from "@/features/icons/item-icon";
import type { AgentSession, SessionTarget } from "@/features/sessions/api";
import { SessionMarkerView, useSession } from "@/features/sessions/session-marker";
import { MARKER_LABELS, markerOf, pausedTooltip } from "@/features/sessions/session-state";
import { StartFreshDialog, StartFreshLabel } from "@/features/sessions/start-fresh";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, taskTitleParam, urlIn } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { PageTop } from "@/shell/page-top";
import { useOpenItem } from "@/shell/use-open-item";
import { errorMessage } from "./api";
import { relativePath } from "./format";
import { projectsQuery, taskQuery, useUpdateTask } from "./queries";
import { backToTodo } from "./task-display";
import { useCanChangeTask } from "./task-files";
import { TASK_COLUMN } from "./task-layout";
import type { Task } from "./types";
import { aboutTask } from "./work-about";
import { ProjectIcon, TasksIcon } from "./work-icons";

/**
 * A task's own page: where it is (its team folder, its project, itself), then its file's page, the one
 * the task has wherever it opens (features/files/editor/task-file-body.tsx). The task's own items come
 * first in ···: its file, back to To do after its agent failed, and starting its agent fresh.
 */
export function TaskPage() {
  const params = useParams({ strict: false }) as { taskId: string; title?: string };
  const { taskId } = params;
  const { workspace } = useActiveWorkspace();
  const task = useQuery(taskQuery(workspace.id, taskId));
  // `/tasks/MKT-12/{title}`: a missing or old title is put right once the task loads.
  const loaded = task.data?.id ? { id: task.data.id, title: task.data.title } : null;
  useCanonicalAddress(loaded ? at.task(loaded) : null, loaded ? params.title === taskTitleParam(loaded) && taskId === loaded.id : true);
  // Home keeps what you open: the task's file opens as a tab there too, in the background.
  const taskNode = task.data?.nodeId ?? null;
  useEffect(() => {
    if (taskNode) keepFileInHome(workspace.id, taskNode);
  }, [taskNode, workspace.id]);

  if (task.isPending) return <TaskSkeleton />;
  // One that loaded stays on screen while its connection is gone.
  if (task.data) return <TaskView task={task.data} />;
  return (
    <>
      <PageTop>
        <Crumbs items={[{ icon: <TasksIcon />, label: taskId }]} />
      </PageTop>
      {isApiError(task.error, "not_found") ? (
        <MissingPage name={taskId} />
      ) : (
        <EmptyState
          title="Can't open this task"
          as="h1"
          note={errorMessage(task.error)}
          action={
            <Button variant="outline" size="page" loading={task.isFetching} onClick={() => void task.refetch()}>
              Try again
            </Button>
          }
        />
      )}
    </>
  );
}

function TaskView({ task }: { task: Task }) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const projects = useQuery(projectsQuery(workspace.id));
  const { byId } = useTaskTeams();
  const canChange = useCanChangeTask();
  const update = useUpdateTask(workspace.id);
  const [startingFresh, setStartingFresh] = useState(false);

  const team = task.teamId ? byId.get(task.teamId) : undefined;
  const project = task.projectId ? projects.data?.find((item) => item.id === task.projectId) : undefined;
  usePageAbout(task.id ? aboutTask({ ...task, id: task.id }) : null, project?.nodeId ?? team?.rootId);

  // The person's own agent here rests between its turns, and comes back when one starts.
  const sessionTarget: SessionTarget = { kind: "task", workspaceId: workspace.id, taskId: task.id! };
  const working = task.running !== null;
  const session = useSession(sessionTarget, `${task.running?.runId ?? ""}:${task.lastRun?.status ?? ""}`);

  const back = canChange(task) ? backToTodo(task) : null;
  const items: FileMenuEntry[] = [
    {
      id: "open-file",
      label: "Open the task file",
      content: <TaskFileLabel path={relativePath(task.path, project?.path ?? (team ? `/${team.name}` : null))} />,
      className: "h-auto py-1",
      onSelect: () => opener.openNode(task.nodeId),
    },
    ...(back ? [{ id: "move-back", label: "Move back to To do", mark: <TaskStatusIcon status="todo" className="size-4" />, onSelect: () => update.mutate({ task, input: back }) }] : []),
    ...(session
      ? [
          {
            id: "start-fresh",
            label: "Start fresh",
            content: <StartFreshItem session={session} working={working} />,
            className: "h-auto py-1",
            onSelect: () => setStartingFresh(true),
          },
        ]
      : []),
  ];

  const places: Places = [
    ...(team ? [{ icon: <TeamFolderSquare team={team} size={16} />, label: team.name, render: <Link {...at.team(team)} /> }] : []),
    ...(project ? [{ icon: <ProjectIcon project={project} />, label: project.name, render: <Link {...at.project(project)} /> }] : []),
    { icon: <ItemIcon nodeId={task.nodeId} icon={task.icon} fallback={<TasksIcon />} />, label: task.title },
  ];
  const header = (controls: ReactNode) => <FileTop id={null} places={places} actions={controls} />;

  return (
    // For the header's own keys. The page under it has a scope of its own.
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col">
      <FilePage
        nodeId={task.nodeId}
        bar={header}
        // Says why nothing happens yet. How it rests is in ···, beside Start fresh.
        action={markerOf(session, working) === "resuming" ? <SessionMarkerView session={session} working={working} /> : undefined}
        menu={{ extra: [items], linkOf: () => urlIn(workspace.slug, at.task({ id: task.id!, title: task.title })) }}
        scoped={false}
        missing={<MissingPage name={task.id ?? task.title} />}
      />
      <StartFreshDialog target={sessionTarget} open={startingFresh} onOpenChange={setStartingFresh} />
    </ShortcutScope>
  );
}

/** Its name and, under it, where the file is. */
function TaskFileLabel({ path }: { path: string }) {
  return (
    <>
      <FileIcon name="task.md" className="mt-0.5 size-4 self-start" />
      <span className="flex min-w-0 flex-col gap-px">
        <span>Open the task file</span>
        <span title={path} className="truncate text-xs leading-4 text-muted-foreground">
          {path}
        </span>
      </span>
    </>
  );
}

/** Start fresh, with how the agent's own place is right now at its right, as a chat's menu says it. */
function StartFreshItem({ session, working }: { session: AgentSession; working: boolean }) {
  const marker = markerOf(session, working);
  return (
    <>
      <StartFreshLabel kind="task" />
      {marker ? (
        <span
          title={marker === "paused" ? `${pausedTooltip(session).title}. The agent picks up right where it left off.` : undefined}
          className="ml-auto flex items-center gap-1.5 self-start text-xs leading-5 text-muted-foreground"
        >
          {marker === "ready" ? <span aria-hidden className="size-1.5 rounded-full bg-success" /> : null}
          <span className="sr-only">Session: </span>
          {MARKER_LABELS[marker]}
        </span>
      ) : null}
    </>
  );
}

/** Where the title, the facts and the first lines will stand. */
function TaskSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true" aria-label="Loading the task">
      <PageTop>
        <Skeleton className="h-3 w-48" />
      </PageTop>
      <div className="@container/page min-h-0 flex-1">
        <div className={cn(TASK_COLUMN, "pt-5")}>
          <Skeleton className="mt-1.5 mb-1 h-6 w-80 max-w-full" />
          <Skeleton className="mt-4 h-4 w-96 max-w-full" />
          <Skeleton className="mt-8 h-3 w-[520px] max-w-full" />
          <Skeleton className="mt-3 h-3 w-[440px] max-w-full" />
        </div>
      </div>
    </div>
  );
}
