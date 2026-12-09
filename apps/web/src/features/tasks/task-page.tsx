import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  CheckmarkSquare02Icon,
  HugeiconsIcon,
  Link01Icon,
  AgentSparkleIcon,
  MoreHorizontalIcon,
  StopIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, taskTitleParam, urlIn } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { useOpenItem } from "@/shell/use-open-item";
import { FileIcon } from "@/features/files/file-icon";
import { FilePage } from "@/features/files/editor/file-page";
import type { TaskPageSlots } from "@/features/files/editor/task-file-body";
import { AgentPicker } from "./agent-picker";
import { errorMessage } from "./api";
import { relativePath } from "./format";
import { projectsQuery, taskQuery, useStartRun, useStopRun, useUpdateTask } from "./queries";
import { startAgainInput } from "@/features/runners/run-wait";
import { Breadcrumb, EmptyState, PageHeader, useTaskTeams } from "./task-bits";
import { useActivityFeed } from "./task-activity";
import { PROPERTIES_COLUMN, TASK_COLUMN } from "./task-layout";
import type { AgentSession, SessionTarget } from "@/features/sessions/api";
import { SessionMarkerView, useSession } from "@/features/sessions/session-marker";
import { StartFreshDialog, StartFreshMenuItem } from "@/features/sessions/start-fresh";
import type { Run, StartRunInput, Task, UpdateTaskInput } from "./types";
import { runSwarmFields } from "@/features/swarms/parse";
import { useTaskStopConfirm } from "@/features/swarms/stop-confirm";
import { keepFileInHome } from "@/features/home/home-keeps";

/**
 * A task (W16), with an agent at work (W17) or its work in review (W18): its file's page, the
 * same one Home shows for the task (the title, the description and the activity under them in one
 * column, the properties at the right), with the agent's controls in the header.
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
  if (task.isError || !task.data) {
    const missing = isApiError(task.error, "not_found");
    return (
      <EmptyState
        icon={<HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.5} className="size-[18px]" />}
        title={missing ? `There's no task ${taskId}` : "Can't open this task"}
        note={missing ? "It may have been moved to another workspace or deleted." : errorMessage(task.error)}
      />
    );
  }
  return <TaskView task={task.data} />;
}

function TaskView({ task }: { task: Task }) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const runningId = task.running?.runId ?? null;
  // Follow the run on the task; with none, replay the newest run for its steps.
  const feed = useActivityFeed(workspace.id, task.id, runningId);
  const { activity, latest, followId } = feed;
  const projects = useQuery(projectsQuery(workspace.id));
  const { byId } = useTaskTeams();
  const update = useUpdateTask(workspace.id);
  const stop = useStopRun(workspace.id, task.id!);
  const startRun = useStartRun(workspace.id, task.id!);
  const [pickerOpen, setPickerOpen] = useState(false);

  const team = task.teamId ? byId.get(task.teamId) : undefined;
  const project = task.projectId ? projects.data?.find((item) => item.id === task.projectId) : undefined;
  const folderPath = project?.path ?? (team ? `/${team.name}` : null);

  const change = (input: UpdateTaskInput) => update.mutate({ task, input });

  const status = task.status ?? "todo";
  const canStart = !task.error && !task.running && status !== "in_review" && status !== "done" && status !== "canceled";
  const stuckWithAgent =
    !task.running && status === "in_progress" && task.assignee?.type === "agent" && (latest?.status === "failed" || latest?.status === "stopped");
  const moveBack = stuckWithAgent ? () => change({ status: "todo", assignee: task.startedBy ? `user:${task.startedBy.id}` : "me" }) : undefined;
  const place = project?.name ?? team?.name ?? "this team";
  // A lead's Stop stops the agents it started too, so it asks first, listing them (features/swarms).
  const runningRun = activity.data?.find((item) => item.run?.id === runningId)?.run;
  const stopAgents = useTaskStopConfirm(runningId, task.running?.agentName ?? "The agent", Boolean(runningRun && runSwarmFields(runningRun).swarm));
  // W103: a run its remote runner ended starts again the same way, on the same runner.
  const startAgain = (run: Run) =>
    startRun.mutate(startAgainInput(run) as StartRunInput, {
      onError: (error) => toast.error("The agent couldn't start again", { description: errorMessage(error, "Try again, or start it elsewhere.") }),
    });

  // The task's file, where it opens from Tasks (shell/open-item.ts): in Files.
  const openFile = (nodeId: string) => opener.openNode(nodeId);

  // The person's own session on the task (W118): its marker beside the menu, and Start fresh in it.
  const sessionTarget: SessionTarget = { kind: "task", workspaceId: workspace.id, taskId: task.id! };
  const session = useSession(sessionTarget, `${followId ?? ""}:${runningId ? "on" : "off"}`);

  const crumbs = [
    { label: team?.name ?? "Team", ...(task.teamId ? at.team(team ?? { id: task.teamId }) : {}) },
    ...(project ? [{ label: project.name, ...at.project(project) }] : []),
    { label: task.id! },
  ];

  const header = (controls: ReactNode) => (
    <>
      <PageHeader
        actions={
          <>
            {/* The file's own controls, as Home's bar has them: its icon, who's here, the save state, Markdown. */}
            {controls}
            <SessionMarkerView session={session} working={Boolean(runningId)} />
            <TaskMenu task={task} session={session} sessionTarget={sessionTarget} onOpenFile={() => openFile(task.nodeId)} onMoveBack={moveBack} />
            {task.running ? (
              <Button variant="outline" shortcut="mod+." loading={stop.isPending} onClick={() => stopAgents.request(() => stop.mutate(task.running!.runId))}>
                <HugeiconsIcon icon={StopIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
                Stop
              </Button>
            ) : canStart ? (
              <AgentPicker
                task={task}
                place={place}
                open={pickerOpen}
                onOpenChange={setPickerOpen}
                trigger={
                  <Button shortcut="mod+enter">
                    <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                    Start with an agent
                  </Button>
                }
              />
            ) : null}
          </>
        }
      >
        <Breadcrumb team={team} crumbs={crumbs} />
      </PageHeader>
      {stopAgents.dialog}
    </>
  );

  // The page is the task file's page, the same as in Home; Tasks gives it the run it follows
  // already (for the header), the activity's actions that open the agent picker, and the file's place.
  const slots: TaskPageSlots = {
    feed,
    activityActions: { onRetry: canStart ? () => setPickerOpen(true) : undefined, onMoveBack: moveBack, onStartAgain: canStart ? startAgain : undefined, starting: startRun.isPending },
    enterKeyTaken: canStart,
    below: (
      <button
        type="button"
        onClick={() => openFile(task.nodeId)}
        className="flex w-fit items-center gap-1.5 pt-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
      >
        <FileIcon name="task.md" strokeWidth={1.75} className="size-3.5" />
        {relativePath(task.path, folderPath)}
      </button>
    ),
  };

  /*
   * The task's page is its file's page, the one Home shows (features/files/editor/task-file-body.tsx),
   * in Home's editor: the title, the properties, the description and the icon edit in place and
   * save the same way, with editing together and an agent's changes to Keep or Rewind. The page
   * is the shortcut scope (⌘↵ starts an agent and ⌘. stops it, with nothing focused too); the
   * file under the header is a scope of its own, where Keep and Rewind take their keys first.
   */
  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col">
      <FilePage
        nodeId={task.nodeId}
        bar={header}
        scoped={false}
        taskPage={slots}
        missing={
          <EmptyState
            icon={<HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.5} className="size-[18px]" />}
            title={`Can't open ${task.id}'s file`}
            note={`${task.path} isn't in the files you can see.`}
          />
        }
      />
    </ShortcutScope>
  );
}

function TaskMenu({
  task,
  session,
  sessionTarget,
  onOpenFile,
  onMoveBack,
}: {
  task: Task;
  session: AgentSession | null;
  sessionTarget: SessionTarget;
  onOpenFile: () => void;
  onMoveBack?: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const [startingFresh, setStartingFresh] = useState(false);
  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" />} />}>
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>More</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className={session ? "w-auto min-w-66" : "w-52"}>
          <DropdownMenuItem
            onClick={() => {
              void navigator.clipboard
                .writeText(urlIn(workspace.slug, at.task({ id: task.id!, title: task.title })))
                .then(() => toast.success("Link copied"))
                .catch(() => toast.error("Couldn't copy the link"));
            }}
          >
            <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onOpenFile}>
            <FileIcon name="task.md" />
            Open the task file
          </DropdownMenuItem>
          {onMoveBack ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onMoveBack}>Move back to Todo</DropdownMenuItem>
            </>
          ) : null}
          {session ? (
            <>
              <DropdownMenuSeparator />
              <StartFreshMenuItem kind="task" onSelect={() => setStartingFresh(true)} />
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <StartFreshDialog target={sessionTarget} open={startingFresh} onOpenChange={setStartingFresh} />
    </>
  );
}

function TaskSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true" aria-label="Loading the task">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-3 pl-4">
        <Skeleton className="h-3 w-48" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <div className={cn(TASK_COLUMN, "flex flex-col gap-3 pt-7")}>
            <Skeleton className="h-6 w-72 max-w-full" />
            <Skeleton className="mt-2 h-3 w-[420px] max-w-full" />
            <Skeleton className="h-3 w-[360px] max-w-full" />
          </div>
        </div>
        <div className={cn(PROPERTIES_COLUMN, "flex flex-col gap-2.5 px-4 pt-7")}>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-32" />
        </div>
      </div>
    </div>
  );
}
