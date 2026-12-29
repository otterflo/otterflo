import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Alert02Icon, ArrowDown01Icon, ArrowUp02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { TASK_STATUSES, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { TaskRunGithub } from "@/features/github/task-code";
import { projectsQuery, taskKeys, taskQuery, useStartRun } from "@/features/tasks/queries";
import { TaskActivity, useActivityFeed } from "@/features/tasks/task-activity";
import { TaskAction } from "@/features/tasks/task-action";
import { backToTodo, canStart } from "@/features/tasks/task-display";
import { TaskFacts } from "@/features/tasks/task-facts";
import { TASK_COLUMN } from "@/features/tasks/task-layout";
import { partsToFinish, useMarkDone } from "@/features/tasks/mark-done";
import { isTold, runNow } from "@/features/tasks/run-facts";
import { TaskOwnParts } from "@/features/tasks/task-sections";
import { useCanChangeTask, useTaskFiles } from "@/features/tasks/task-files";
import { TaskProblemBanner } from "@/features/tasks/task-problem";
import { TaskRun } from "@/features/tasks/task-run";
import { withDetails, wholeTask } from "@/features/tasks/task-saves";
import { TitleInput } from "@/features/tasks/title-input";
import { useTaskChanges } from "@/features/tasks/use-task-changes";
import { finishedRun } from "@/features/tasks/what-changed";
import { WorkDone } from "@/features/tasks/work-done";
import { startAgainInput } from "@/features/runners/run-wait";
import { runSwarmFields } from "@/features/swarms/parse";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useNow } from "@/lib/use-now";
import { errorMessage } from "@/features/tasks/api";
import type { TaskSaveHold } from "@/features/tasks/task-save-guard";
import { descriptionOf, setFieldLine, splitTaskText, withDescription, type TaskTextParts } from "@/features/tasks/task-text";
import type { Project, Run, StartRunInput, Task, TaskSummary, UpdateTaskInput } from "@/features/tasks/types";
import { pageStem } from "../display-name";
import { filesStore } from "../files-store";
import type { BodyMode, FileBodyProps } from "./file-body";
import { MarkdownBody } from "./markdown-body";

/*
 * A task's file is the task, wherever it opens: from Tasks (features/tasks/task-page.tsx), from a chat
 * and from Files.
 *
 * - Its page: the title, edited in place, with the one thing to do at its right, what is known of it in
 *   one line, then its description in the page editor. Above that stands the agent at work on it or the
 *   work someone looks at now (features/tasks/task-run.tsx), under it the task's own parts
 *   (features/tasks/task-sections.tsx) and its activity. No front matter anywhere. Facts change through
 *   the tasks API; the description is the file's text after its front matter, saved by the panel.
 * - Its Markdown, from ···: the facts stay above in one line, and the front matter in the raw text is
 *   grayed under "Properties are edited above". An edit there that would break the task is held by the
 *   panel's save guard, and the problem shows in the front matter with its fix.
 */

export type SaveState = "saved" | "saving" | "unsaved";

export interface TaskFileBodyProps extends FileBodyProps {
  mode: BodyMode;
  workspaceId: string;
  /** The panel's save state: "saving" while a draft waits or a save is on its way. */
  saveState: SaveState;
  /** A raw-text save the guard held back, or null. */
  hold: TaskSaveHold | null;
  /** The raw text is read only: someone else is editing the live description (contracts/live.md, "Raw source"). */
  sourceLocked?: boolean;
  /** What says so, above the raw text. */
  sourceNotice?: ReactNode;
}

/** "MKT-12 Draft launch emails.md" → "Draft launch emails", for a file the API hasn't read yet. */
function titleFromName(name: string): string {
  const stem = pageStem(name).trim();
  return /^[A-Za-z]{2,5}-\d{1,9}\s+(.+)$/.exec(stem)?.[1]?.trim() || stem;
}

export function TaskFileBody(props: TaskFileBodyProps) {
  const { node, value, onChange, onSaveNow, editable, mode, workspaceId, saveState, hold, sourceLocked = false, sourceNotice } = props;
  const { taskOf, loading, failed, sharesId } = useTaskFiles();
  const row = taskOf(node);
  // A change to a file that needs fixing rewrites it cleanly. But `PATCH /v1/tasks/:id` changes
  // the file that owns the ID, so a file that shares its ID with another can't be changed here,
  // and the ID's activity isn't this file's.
  const taskId = row?.id && !sharesId(row) ? row.id : null;
  const canChange = editable && taskId !== null;
  const asked = useQuery({ ...taskQuery(workspaceId, taskId ?? ""), enabled: taskId !== null });
  const { task, change, flush, saving } = useTaskChanges({ node, workspaceId, task: row && withDetails(row, asked.data), saveState, onSaveNow });
  const projects = useQuery(projectsQuery(workspaceId));
  const project = task?.projectId ? projects.data?.find((item) => item.id === task.projectId) : undefined;

  // Fix it and going back to a version replace the file: a held draft is dropped, any other one is saved first.
  const beforeFix = useCallback(async () => {
    if (hold) {
      filesStore(workspaceId).setDraft(node.id, null);
      return true;
    }
    return flush();
  }, [hold, flush, workspaceId, node.id]);

  const banner = task?.error ? <TaskProblemBanner task={task} beforeChange={beforeFix} /> : null;
  const facts = (leading?: ReactNode) =>
    task ? (
      <TaskFacts task={task} project={project} canChange={canChange} onChange={(input) => void change(input)} leading={leading} />
    ) : (
      <FactsPlaceholder loading={loading} failed={failed} />
    );

  if (mode === "source") {
    return (
      <div className="@container/page flex min-h-0 min-w-0 flex-1 flex-col">
        <div className={cn(TASK_COLUMN, "flex flex-col gap-3.5 pt-3.5 pb-3")}>
          {banner}
          {facts(task?.id ? <span className="text-sm text-muted-foreground tabular-nums">{task.id}</span> : null)}
        </div>
        <TaskSource value={value} onChange={onChange} onSaveNow={onSaveNow} editable={editable && !sourceLocked} hold={hold} notice={sourceNotice} />
      </div>
    );
  }

  return (
    <TaskPage
      {...props}
      title={task?.title ?? titleFromName(node.name)}
      task={asked.data && task ? wholeTask(asked.data, task) : null}
      onReload={asked.isError && !asked.data ? () => void asked.refetch() : undefined}
      facts={facts()}
      project={project}
      saving={saving}
      canChange={canChange}
      taskId={taskId}
      banner={banner}
      onTaskChange={change}
    />
  );
}

function FactsPlaceholder({ loading, failed }: { loading: boolean; failed: boolean }) {
  if (loading) {
    return (
      <div className="flex h-6 items-center gap-[18px]" aria-busy="true" aria-label="Loading the task">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3.5 w-20" />
      </div>
    );
  }
  return (
    <p className="flex min-h-6 items-center text-sm text-muted-foreground">
      {failed ? "Can't read what is set on this task. The description still saves." : "Otterflo hasn't read this task yet."}
    </p>
  );
}

// The page ----------------------------------------------------------------------------------

function TaskPage({
  node,
  workspaceId,
  value,
  onChange,
  onSaveNow,
  editable,
  live,
  title,
  task,
  onReload,
  taskId,
  facts,
  project,
  saving,
  canChange,
  banner,
  onTaskChange,
}: TaskFileBodyProps & {
  title: string;
  /** All of it, once it is known. */
  task: Task | null;
  /** Asks for it once more, when it couldn't be read. */
  onReload?: () => void;
  /** Its ID, when this file owns it: only then its activity and its agents are this file's. */
  taskId: string | null;
  /** The line under the title. */
  facts: ReactNode;
  project: Project | undefined;
  /** A change to it is on its way: the description waits for the version that makes. */
  saving: boolean;
  canChange: boolean;
  banner: ReactNode;
  onTaskChange: (input: UpdateTaskInput) => Promise<boolean>;
}) {
  const { me } = useActiveWorkspace();
  const parts = useMemo(() => splitTaskText(value), [value]);
  // The description the editor last reported, so its own spelling (a newline at the end) comes back unchanged.
  const reported = useRef<string | null>(null);
  const read = descriptionOf(parts.body);
  const description = reported.current !== null && reported.current.trimEnd() === read ? reported.current : read;

  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const onDescription = useCallback((next: string) => {
    reported.current = next;
    latest.current.onChange(withDescription(latest.current.value, next));
  }, []);

  const { byId } = useTaskTeams();
  const team = task?.teamId ? byId.get(task.teamId) : undefined;
  // Where an agent works: the project's folder, or the team folder.
  const folderPath = project?.path ?? (team ? `/${team.name}` : null);
  const place = project?.name ?? team?.name ?? "this team folder";

  const { activity, run, live: view, cards, above } = useActivityFeed(workspaceId, taskId, task);
  const now = useNow(15_000);

  const startRun = useStartRun(workspaceId, taskId ?? "");
  const [picking, setPicking] = useState(false);
  const startable = canChange && task !== null && canStart(task);
  const back = canChange && task ? backToTodo(task) : null;
  // A run its remote runner ended starts again the same way, on the same runner.
  const startAgain = (run: Run) =>
    startRun.mutate(startAgainInput(run) as StartRunInput, {
      onError: (error) => toast.error("The agent couldn't start again", { description: errorMessage(error, "Try again, or start it elsewhere.") }),
    });
  // The parts its subagents finished are done with it, where the reader can change them.
  const queryClient = useQueryClient();
  const canChangeTask = useCanChangeTask();
  const finish = useMarkDone(workspaceId);
  const markDone = async (says?: string) => {
    if (!task) return;
    const all = queryClient.getQueryData<TaskSummary[]>(taskKeys.list(workspaceId, {})) ?? [];
    await finish([task, ...partsToFinish(all, task.id!).filter(canChangeTask)], task.id!, { change: onTaskChange, says });
  };
  // What the newest finished run left: open above while someone looks at it, one line under the description afterwards.
  const done = above === "review" ? run : finishedRun(activity.data);
  const work = (shown: boolean) =>
    done && task?.id ? (
      <WorkDone key={done.id} task={task} run={done} paths={done === run ? runNow(done, view).changedFiles : undefined} shown={shown} own={node.id} canChange={canChange} me={me.user.id} workspaceId={workspaceId} />
    ) : null;
  // What GitHub says of the newest run's work belongs to that run where it stands, else to the task's code.
  const github = run && taskId ? <TaskRunGithub workspaceId={workspaceId} taskId={taskId} run={run} live={view} now={now} /> : null;
  const activityFailed = activity.isError && !activity.data;

  return (
    // ⌘↵ presses the page's button and ⌘. stops its agent, with the cursor on the page or nowhere.
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="@container/page flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <div className={cn(TASK_COLUMN, "flex flex-col pt-5")}>
          {banner ? <div className="pb-4">{banner}</div> : null}
          <div className="flex flex-col items-start gap-x-3 gap-y-2.5 @min-[560px]/page:flex-row">
            <div className="w-full min-w-0 py-0.5 @min-[560px]/page:flex-1">
              <TitleInput title={title} disabled={!canChange} onSave={(title) => void onTaskChange({ title })} />
            </div>
            {task ? (
              <TaskAction task={task} place={place} canChange={canChange} me={me.user.id} leads={Boolean(task.running && run && runSwarmFields(run).swarm)} picking={picking} onPicking={setPicking} onChange={onTaskChange} onDone={markDone} />
            ) : null}
          </div>
          <div className="pt-2">{facts}</div>
          {above && run && taskId ? (
            <div className="flex min-w-0 flex-col gap-[18px] pt-6">
              <TaskRun
                why={above}
                run={run}
                view={view}
                cards={cards}
                me={me.user.id}
                workspaceId={workspaceId}
                taskId={taskId}
                now={now}
                onStart={startable ? () => setPicking(true) : undefined}
                onStartAgain={startable ? () => startAgain(run) : undefined}
                starting={startRun.isPending}
                onMoveBack={back ? () => void onTaskChange(back) : undefined}
              >
                {isTold(above) ? github : null}
              </TaskRun>
              {above === "review" ? work(true) : null}
            </div>
          ) : null}
          {above && (editable || description.trim()) ? <SectionTitle className="pt-[26px]">What was asked</SectionTitle> : null}
        </div>
        {/* With the activity under it, the description is as tall as its text. */}
        <div className={cn("flex shrink-0 flex-col", taskId ? (above ? "pt-1" : "pt-[22px]") : "grow")}>
          <MarkdownBody
            node={node}
            value={description}
            onChange={onDescription}
            onSaveNow={onSaveNow}
            editable={editable && !saving}
            live={live}
            followed={Boolean(taskId)}
          />
        </div>
        {task ? (
          <div className={cn(TASK_COLUMN, "flex flex-col gap-6 pt-6 empty:hidden")}>
            {above === "review" ? null : work(false)}
            <TaskOwnParts task={task} live={view} folderPath={folderPath} canChange={canChange}>
              {isTold(above) ? null : github}
            </TaskOwnParts>
          </div>
        ) : onReload && !activityFailed ? (
          <p role="status" className={cn(TASK_COLUMN, "pt-6 text-sm text-muted-foreground")}>
            Couldn't load the rest of this task.{" "}
            <Button variant="link" size="sm" className="h-auto px-0" onClick={onReload}>
              Try again
            </Button>
          </p>
        ) : null}
        {taskId ? (
          <div className={cn(TASK_COLUMN, above ? "pt-6" : "pt-7", "pb-16")}>
            <TaskActivity
              items={activity.data}
              loading={activity.isPending}
              failed={activityFailed}
              onTryAgain={() => {
                void activity.refetch();
                onReload?.();
              }}
              taskId={taskId}
              workspaceId={workspaceId}
              me={me.user.id}
              reviewer={task?.reviewer ?? null}
              run={run}
              view={view}
              cards={cards}
              above={above}
              own={node.id}
              now={now}
            />
          </div>
        ) : null}
      </div>
    </ShortcutScope>
  );
}

// Its Markdown -----------------------------------------------------------------------------

const LINE_PX = 21;

function lineOfKey(head: string, key: string): number {
  const lines = head.split("\n");
  return lines.findIndex((line) => new RegExp(`^[ \\t]*${key}[ \\t]*:`, "i").test(line));
}

function valueOfKey(head: string, key: string): string | null {
  const line = head.split("\n").find((item) => new RegExp(`^[ \\t]*${key}[ \\t]*:`, "i").test(item));
  if (line === undefined) return null;
  return line.slice(line.indexOf(":") + 1).trim().replace(/^["']|["']$/g, "");
}

/** A textarea that grows with its text. `wrap` off keeps one line per row, so a line can be marked. */
function GrowingTextarea({
  value,
  onChange,
  onSaveNow,
  label,
  readOnly,
  wrap,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSaveNow: () => void;
  label: string;
  readOnly: boolean;
  wrap: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      onSaveNow();
    }
  }

  return (
    <textarea
      ref={ref}
      aria-label={label}
      value={value}
      readOnly={readOnly}
      spellCheck={false}
      wrap={wrap ? "soft" : "off"}
      rows={1}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className={cn(
        "block w-full resize-none overflow-hidden bg-transparent font-mono text-sm leading-[21px] outline-none selection:bg-primary/18 [tab-size:4]",
        !wrap && "overflow-x-auto whitespace-pre",
        className,
      )}
    />
  );
}

function TaskSource({
  value,
  onChange,
  onSaveNow,
  editable,
  hold,
  notice,
}: {
  value: string;
  onChange: (text: string) => void;
  onSaveNow: () => void;
  editable: boolean;
  hold: TaskSaveHold | null;
  notice?: ReactNode;
}) {
  // The split follows the person's typing; text from outside (a save elsewhere, Undo) splits again.
  const split = useRef<{ text: string; parts: TaskTextParts }>({ text: value, parts: splitTaskText(value) });
  if (split.current.text !== value) split.current = { text: value, parts: splitTaskText(value) };
  const { head, body } = split.current.parts;
  // Shown without the front matter's last newline and the blank lines before the description;
  // both go back in on every edit, so the file keeps its bytes.
  const headEnd = /\r?\n$/.exec(head)?.[0] ?? "";
  const bodyLead = /^(?:[ \t]*\r?\n)*/.exec(body)![0];

  const edit = (parts: TaskTextParts) => {
    const text = parts.head + parts.body;
    split.current = { text, parts };
    onChange(text);
  };

  const statusLine = hold?.status ? lineOfKey(head, "status") : -1;
  const badStatus = hold?.status ? valueOfKey(head, "status") : null;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto border-t border-border">
      <div className={cn(TASK_COLUMN, "pt-3.5 pb-24")}>
        {notice}
        {head ? (
          <div className="mb-3.5 overflow-hidden rounded-md border border-border bg-muted">
            <div className="flex h-7 items-center gap-1.5 border-b border-border bg-muted px-2.5 text-xs font-medium text-muted-foreground">
              <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} aria-hidden className="size-[13px]" />
              Properties are edited above
            </div>
            <div className="relative pt-2 pb-2.5">
              {statusLine >= 0 ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 border-l-2 border-destructive bg-destructive/8"
                  style={{ top: 8 + statusLine * LINE_PX, height: LINE_PX }}
                />
              ) : null}
              <GrowingTextarea
                label="Front matter"
                value={head.slice(0, head.length - headEnd.length)}
                onChange={(next) => edit({ head: next + headEnd, body })}
                onSaveNow={onSaveNow}
                readOnly={!editable}
                wrap={false}
                className="relative px-3 text-muted-foreground"
              />
              {hold ? (
                <HoldStrip
                  hold={hold}
                  badStatus={badStatus}
                  onPickStatus={(status) => onChange(setFieldLine(value, "status", status))}
                  onUndo={() => onChange(hold.lastGood)}
                />
              ) : null}
            </div>
          </div>
        ) : hold ? (
          <div className="mb-3.5 overflow-hidden rounded-md border border-border">
            <HoldStrip hold={hold} badStatus={null} onPickStatus={() => {}} onUndo={() => onChange(hold.lastGood)} />
          </div>
        ) : null}
        <GrowingTextarea
          label="Description"
          value={body.slice(bodyLead.length)}
          onChange={(next) => edit({ head, body: bodyLead + next })}
          onSaveNow={onSaveNow}
          readOnly={!editable}
          wrap
          className="text-foreground"
        />
      </div>
    </div>
  );
}

/** What's wrong, not saved yet, with the fix. */
function HoldStrip({
  hold,
  badStatus,
  onPickStatus,
  onUndo,
}: {
  hold: TaskSaveHold;
  badStatus: string | null;
  onPickStatus: (status: string) => void;
  onUndo: () => void;
}) {
  const message = hold.status && badStatus ? `“${badStatus}” isn’t a status` : hold.error.replace(/\.\s*$/, "");
  return (
    <div role="alert" className="flex items-center gap-2 border-l-2 border-destructive bg-destructive/8 py-1.5 pr-2 pl-3">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 flex-1 text-xs font-medium text-destructive">{message} · not saved yet</span>
      {hold.status ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
            Pick a status
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" className="size-3 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {TASK_STATUSES.map((status) => (
              <DropdownMenuItem key={status} onClick={() => onPickStatus(status)}>
                <TaskStatusIcon status={status} className="size-3.5" />
                {taskStatusLabels[status]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <Button size="sm" variant="ghost" shortcut="mod+z" onClick={onUndo}>
        Undo
      </Button>
    </div>
  );
}
