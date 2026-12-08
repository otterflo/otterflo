import { useQuery } from "@tanstack/react-query";
import { PAGE_HEADER_GROUP, PageHeaderIcon } from "@/features/icons";
import { useParams } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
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
  ArrowDown01Icon,
  ArrowRight01Icon,
  CheckmarkSquare02Icon,
  Folder01Icon,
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
import { useTreeState } from "@/lib/storage/workspace-storage";
import { descendantIds, nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { FileIcon } from "@/features/files/file-icon";
import { agentDisplayName } from "@/lib/agents";
import { AgentPicker } from "./agent-picker";
import { conflictingTask, errorMessage } from "./api";
import { firstName, folderLabel, plural, relativePath, timeAgo } from "./format";
import { projectsQuery, taskQuery, useStartRun, useStopRun, useUpdateTask } from "./queries";
import { startAgainInput } from "@/features/runners/run-wait";
import { ReviewSection } from "./review-section";
import { AgentTile, Breadcrumb, EmptyState, PageHeader, useNow, useTaskTeams } from "./task-bits";
import { TaskActivity, useActivityFeed } from "./task-activity";
import { PROPERTIES_COLUMN, TASK_COLUMN } from "./task-layout";
import { TaskDescription, type SaveResult } from "./task-description";
import { TaskDesigns } from "./task-designs";
import { TaskProblemBanner } from "./task-problem";
import { TaskPropertiesPanel } from "./task-properties-panel";
import { DesignReview, DesignReviewFooter } from "@/features/design/review/design-review";
import { TaskCodeCard } from "@/features/github/task-code";
import { canManageWorkspace } from "@/features/settings/permissions";
import type { AgentSession, SessionTarget } from "@/features/sessions/api";
import { SessionMarkerView, useSession } from "@/features/sessions/session-marker";
import { StartFreshDialog, StartFreshMenuItem } from "@/features/sessions/start-fresh";
import type { Run, StartRunInput, Task, UpdateTaskInput } from "./types";
import { AgentsItStarted } from "@/features/swarms/task-lines";
import { SummaryText } from "@/features/runs/summary-text";
import { runSwarmFields } from "@/features/swarms/parse";
import { useTaskStopConfirm } from "@/features/swarms/stop-confirm";
import { keepFileInHome } from "@/features/home/home-keeps";

/**
 * A task (W16), with an agent at work (W17) or its work in review (W18), Linear-style: the title,
 * the description, where agents write, then the activity under them in one centered column; the
 * properties in a column of their own at the right.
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
  const { me, workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const tree = useTreeState();
  const runningId = task.running?.runId ?? null;
  // Follow the run on the task; with none, replay the newest run for its steps.
  const { activity, latest, followId, live } = useActivityFeed(workspace.id, task.id, runningId);
  const projects = useQuery(projectsQuery(workspace.id));
  const { byId } = useTaskTeams();
  const update = useUpdateTask(workspace.id);
  const stop = useStopRun(workspace.id, task.id!);
  const startRun = useStartRun(workspace.id, task.id!);
  const now = useNow(15_000);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showBrief, setShowBrief] = useState(false);

  const team = task.teamId ? byId.get(task.teamId) : undefined;
  const project = task.projectId ? projects.data?.find((item) => item.id === task.projectId) : undefined;
  const folderPath = project?.path ?? (team ? `/${team.name}` : null);
  const scroller = useRef<HTMLDivElement>(null);

  const change = (input: UpdateTaskInput) => update.mutate({ task, input });
  const saveDescription = async (description: string, baseVersion: number): Promise<SaveResult> => {
    try {
      const saved = await update.mutateAsync({ task, input: { description }, baseVersion });
      return { status: "saved", version: saved.version };
    } catch (error) {
      return { status: conflictingTask(error) ? "conflict" : "failed" };
    }
  };
  const markDone = async () => {
    try {
      await update.mutateAsync({ task, input: { status: "done" } });
      toast.success(`${task.id} is done`);
      return true;
    } catch {
      return false;
    }
  };

  const reviewRun: Run | null = task.status === "in_review" && !task.running && latest?.status === "finished" ? latest : null;
  const status = task.status ?? "todo";
  const canStart = !task.error && !task.running && status !== "in_review" && status !== "done" && status !== "canceled";
  const stuckWithAgent =
    !task.running && status === "in_progress" && task.assignee?.type === "agent" && (latest?.status === "failed" || latest?.status === "stopped");
  const place = project?.name ?? team?.name ?? "this team";
  // A lead's Stop stops the agents it started too, so it asks first, listing them (features/swarms).
  const runningRun = activity.data?.find((item) => item.run?.id === runningId)?.run;
  const stopAgents = useTaskStopConfirm(runningId, task.running?.agentName ?? "The agent", Boolean(runningRun && runSwarmFields(runningRun).swarm));
  // W103: a run its remote runner ended starts again the same way, on the same runner.
  const startAgain = (run: Run) =>
    startRun.mutate(startAgainInput(run) as StartRunInput, {
      onError: (error) => toast.error("The agent couldn't start again", { description: errorMessage(error, "Try again, or start it elsewhere.") }),
    });

  // The task's file and its folders, where they open from Tasks (shell/open-item.ts): in Files.
  const openFile = (nodeId: string) => opener.openNode(nodeId);
  const openFolder = (path: string) => {
    const node = nodeAtPath(tree, path);
    if (node) opener.openNode(node.id);
  };

  // The person's own session on the task (W118): its marker beside the menu, and Start fresh in it.
  const sessionTarget: SessionTarget = { kind: "task", workspaceId: workspace.id, taskId: task.id! };
  const session = useSession(sessionTarget, `${followId ?? ""}:${runningId ? "on" : "off"}`);

  const crumbs = [
    { label: team?.name ?? "Team", ...(task.teamId ? at.team(team ?? { id: task.teamId }) : {}) },
    ...(project ? [{ label: project.name, ...at.project(project) }] : []),
    { label: task.id! },
  ];

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            <SessionMarkerView session={session} working={Boolean(runningId)} />
            <TaskMenu
              task={task}
              session={session}
              sessionTarget={sessionTarget}
              onOpenFile={() => openFile(task.nodeId)}
              onMoveBack={stuckWithAgent ? () => change({ status: "todo", assignee: task.startedBy ? `user:${task.startedBy.id}` : "me" }) : undefined}
            />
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
      <div className="flex min-h-0 flex-1">
        {/*
          Linear-style: the title, the description and what belongs to it, then the activity, in
          one centered column that scrolls; the properties in their own column at the right. A
          change to a file that needs fixing rewrites it cleanly (contracts/tasks-api.md), so
          nothing locks.
        */}
        <div ref={scroller} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          <div className={cn(TASK_COLUMN, "flex flex-col gap-4 pt-7 pb-10")}>
            {task.error ? <TaskProblemBanner task={task} updatedBy={task.updatedBy} onOpenFile={() => openFile(task.nodeId)} /> : null}
            <div className={cn("flex flex-col gap-1", PAGE_HEADER_GROUP)}>
              <PageHeaderIcon nodeId={task.nodeId} icon={task.icon} canEdit={Boolean(task.id)} />
              <TaskTitle title={task.title} onSave={(title) => change({ title })} />
            </div>

            {reviewRun ? (
              <>
                <RunSummary run={reviewRun} now={now} />
                <ReviewSection run={reviewRun} onMarkDone={markDone} marking={update.isPending} />
                <button
                  type="button"
                  className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
                  aria-expanded={showBrief}
                  onClick={() => setShowBrief((value) => !value)}
                >
                  <HugeiconsIcon icon={showBrief ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                  What was asked
                </button>
                {showBrief ? <TaskDescription text={task.description} version={task.version} onSave={saveDescription} /> : null}
              </>
            ) : (
              <div className="flex max-w-[600px] flex-col gap-2.5">
                <TaskDescription text={task.description} version={task.version} onSave={saveDescription} />
              </div>
            )}

            {/* A task lead's agents: their tasks with their states (features/swarms). */}
            <AgentsItStarted task={task} />

            {/* Code the task changed (W115a, W115b): its branch, pull request and checks. */}
            <TaskCodeCard
              workspaceId={workspace.id}
              taskId={task.id!}
              live={live}
              canChangeWatch={canManageWorkspace(workspace.role) || (task.startedBy?.type === "user" && task.startedBy.id === me.user.id)}
            />

            {/* A design request (W109): its design and "Before you approve". */}
            <DesignReview task={task} />

            {/* The designs the task points at (board 3RXY-0): they stay where they are, never inside the task. */}
            <TaskDesigns task={task} folderPath={folderPath} canEdit={Boolean(task.id)} />

            {!reviewRun && folderPath ? <WritesTo path={folderPath} onOpen={() => openFolder(folderPath)} /> : null}

            <button
              type="button"
              onClick={() => openFile(task.nodeId)}
              className="flex w-fit items-center gap-1.5 pt-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
            >
              <FileIcon name="task.md" strokeWidth={1.75} className="size-3.5" />
              {relativePath(task.path, folderPath)}
            </button>

            <TaskActivity
              items={activity.data}
              loading={activity.isPending}
              taskId={task.id!}
              workspaceId={workspace.id}
              me={me.user.id}
              live={followId ? live : null}
              liveRunId={followId}
              now={now}
              scroller={scroller}
              onRetry={canStart ? () => setPickerOpen(true) : undefined}
              onMoveBack={stuckWithAgent ? () => change({ status: "todo", assignee: task.startedBy ? `user:${task.startedBy.id}` : "me" }) : undefined}
              onStartAgain={canStart ? startAgain : undefined}
              starting={startRun.isPending}
              className="mt-4 border-t border-border pt-6"
            />
          </div>
          {/* ⌘↵ stays with Start or Mark done when either shows. */}
          <DesignReviewFooter task={task} shortcuts={!reviewRun && !canStart} className={TASK_COLUMN} />
        </div>

        <div className={cn(PROPERTIES_COLUMN, "overflow-y-auto pt-5")}>
          <TaskPropertiesPanel task={task} project={project} onChange={change} disabled={update.isPending} />
        </div>
      </div>
    </ShortcutScope>
  );
}

/** The title, 20 semibold; click to rename (↵ saves, Esc cancels). */
function TaskTitle({ title, disabled, onSave }: { title: string; disabled?: boolean; onSave: (title: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== title) onSave(next);
    else setDraft(title);
  };

  if (editing) {
    return (
      <input
        autoFocus
        aria-label="Title"
        value={draft}
        maxLength={200}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(title);
            setEditing(false);
          }
        }}
        className="-mx-1.5 h-8 max-w-[640px] rounded-md border border-border-focus bg-background px-1.5 text-xl font-semibold tracking-[-0.01em] text-foreground outline-none"
      />
    );
  }
  return (
    <h1
      className={cn(
        "-mx-1.5 max-w-[640px] rounded-md px-1.5 text-xl leading-7 font-semibold tracking-[-0.01em] text-foreground",
        !disabled && "cursor-text hover:bg-accent/60",
      )}
      onClick={() => !disabled && setEditing(true)}
    >
      {title}
    </h1>
  );
}

/** Who finished, when, and what they say they did (W18). */
function RunSummary({ run, now }: { run: Run; now: Date }) {
  return (
    <div className="flex w-full max-w-[640px] flex-col gap-2">
      <div className="flex items-center gap-2">
        <AgentTile size="sm" />
        <span className="text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{agentDisplayName(run.agent)}</span> for {firstName(run.startedBy.name)} · finished{" "}
          {timeAgo(run.finishedAt, now)}
        </span>
      </div>
      {run.summary ? (
        <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">
          <SummaryText text={run.summary} />
        </p>
      ) : null}
    </div>
  );
}

/** Where agents write (W16): the folder a run works in, the project's or the team's. */
function WritesTo({ path, onOpen }: { path: string; onOpen: () => void }) {
  const tree = useTreeState();
  const node = nodeAtPath(tree, path);
  const files = useMemo(
    () => (node ? descendantIds(tree, node.id).filter((id) => tree.nodes.get(id)?.kind === "file").length : 0),
    [tree, node],
  );
  return (
    <div className="flex max-w-[600px] flex-col gap-2 pt-2">
      <span className="text-xs font-medium text-muted-foreground">Agents work in</span>
      <button
        type="button"
        onClick={onOpen}
        disabled={!node}
        className="flex h-11 items-center gap-2.5 rounded-lg border border-border pr-3 pl-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:border-border-focus"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted">
          <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} aria-hidden className="size-4 text-foreground" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{node?.name ?? folderLabel(path)}</span>
          <span className="truncate text-xs text-muted-foreground">
            {folderLabel(path)} · {node ? (files === 0 ? "empty" : plural(files, "file", "files")) : "not found"}
          </span>
        </span>
        <span className="shrink-0 text-xs font-medium text-link">Open</span>
      </button>
    </div>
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
