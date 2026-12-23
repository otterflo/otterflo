import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Alert02Icon, ArrowDown01Icon, ArrowUp02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { TASK_STATUSES, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { fitField, onWidthChange } from "@/features/chats/auto-grow";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { DesignReviewFooter } from "@/features/design/review/design-review";
import { projectsQuery, taskQuery, useUpdateTask } from "@/features/tasks/queries";
import { TaskActivity, useActivityFeed, type ActivityFeed } from "@/features/tasks/task-activity";
import { useNow, useTaskTeams } from "@/features/tasks/task-bits";
import { reviewRunOf, TaskOwnParts, TaskPageTabs, TaskRunReview, type TaskPageTab } from "@/features/tasks/task-sections";
import { gitPreview } from "@/features/github/git-preview";
import { CodeTab, useCodeTabCount } from "@/features/github/changes/code-tab";
import { useSyncTaskNode, useTaskFiles } from "@/features/tasks/task-files";
import { TaskProblemBanner } from "@/features/tasks/task-problem";
import { TaskProperties, TaskPropertyRows } from "@/features/tasks/task-properties";
import { TaskPropertiesPanel } from "@/features/tasks/task-properties-panel";
import { clampTaskPropertiesWidth, resizeTaskProperties, TASK_PROPERTIES_WIDTH, TASK_PROPERTIES_WIDTH_KEY } from "@/features/tasks/properties-width";
import { isNumber, useStoredState } from "@/lib/local-storage";
import type { TaskSaveHold } from "@/features/tasks/task-save-guard";
import { descriptionOf, setFieldLine, splitTaskText, withDescription, type TaskTextParts } from "@/features/tasks/task-text";
import type { TaskSummary, UpdateTaskInput } from "@/features/tasks/types";
import { pageStem } from "../display-name";
import { filesStore } from "../files-store";
import type { AgentReview } from "./use-review";
import type { BodyMode, FileBodyProps } from "./file-body";
import { MarkdownBody } from "./markdown-body";

/*
 * A task file opened from Files is the task (Paper "Web app · Editing in place", W71a–c). The
 * task's page in Tasks is this page too, in the same editor (features/tasks/task-page.tsx), under
 * Tasks' header with the agent picker (`TaskPageSlots`):
 *
 * - The page (W71a): an editable title and the description in the page editor, an agent's work in
 *   review above it, the task's own parts under it (features/tasks/task-sections.tsx: agents it
 *   started, code, a design request, linked designs, the folder agents work in), then the task's
 *   activity with the comment box at its end. The properties are a panel at the right (rows
 *   under the title in a narrow pane). No YAML anywhere. Properties change through the tasks
 *   API; the description is the file's text after its front matter, saved by the panel.
 * - Markdown in the bar's Task | Markdown switch (W71b): the properties stay above in one line,
 *   and the front matter in the raw text is grayed under "Properties are edited above".
 * - A raw-text edit that would break the task (W71c) is held by the panel's save guard; the
 *   problem shows in the front matter with its fix.
 *
 * Saving order: a property change first saves a waiting description draft (the panel's
 * `onSaveNow`) and waits for it to land, with the description read-only meanwhile, then sends
 * the change with the version that save made. The tree takes the file's new version right away,
 * so the description is never based on a version the property change replaced.
 */

export type SaveState = "saved" | "saving" | "unsaved";

/**
 * What the task page in Tasks gives this page (features/tasks/task-page.tsx). The page is the same
 * in Home and in Tasks; Tasks' header has the agent picker (Start, Stop), so the activity's
 * actions that open it come from there, and the run it follows already.
 */
export interface TaskPageSlots {
  /** The task's activity and the run it follows, when the page around follows them already (one stream per run). */
  feed?: ActivityFeed;
  /** The activity's actions that need the page around: try again (the agent picker), move back, start again. */
  activityActions?: Pick<ComponentProps<typeof TaskActivity>, "onRetry" | "onMoveBack" | "onStartAgain" | "starting">;
  /** The page around has a button on ⌘↵ (Start with an agent): the design review's buttons go without keys. */
  enterKeyTaken?: boolean;
  /** Under the task's own parts, above the activity (Tasks: the task file's place). */
  below?: ReactNode;
}

/** The column the title, the description and the activity share (the page editor's, page-editor.tsx). */
export const TASK_FILE_COLUMN = "mx-auto w-full max-w-[880px] pr-16 pl-18";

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
  /** What the task page in Tasks adds to the page; none in Home. */
  slots?: TaskPageSlots;
}

/** "MKT-12 Draft launch emails.md" → "Draft launch emails", for a file the API hasn't read yet. */
function titleFromName(name: string): string {
  const stem = pageStem(name).trim();
  return /^[A-Za-z]{2,5}-\d{1,9}\s+(.+)$/.exec(stem)?.[1]?.trim() || stem;
}

/** An agent's changed lines, moved from the whole file to the description (lines in the front matter drop out). */
export function descriptionReview(review: AgentReview | null, parts: TaskTextParts): AgentReview | null {
  if (!review) return null;
  const lead = /^(?:[ \t]*\r?\n)*/.exec(parts.body)![0];
  const offset = (parts.head.match(/\n/g)?.length ?? 0) + (lead.match(/\n/g)?.length ?? 0);
  if (offset === 0) return review;
  const hunks = review.hunks
    .filter((hunk) => hunk.start + Math.max(hunk.lines, 1) - 1 > offset)
    .map((hunk) => ({ ...hunk, start: Math.max(1, hunk.start - offset) }));
  return { ...review, hunks };
}

/**
 * Property changes that never race a description draft: save what waits, then change the task
 * with the version that save made, then show the file's new version.
 */
function usePropertyChanges(node: FileBodyProps["node"], workspaceId: string, task: TaskSummary | undefined, saveState: SaveState, onSaveNow: () => void) {
  const session = useWorkspaceStorage();
  const update = useUpdateTask(workspaceId);
  const syncNode = useSyncTaskNode();
  const [busy, setBusy] = useState(false);
  const state = useRef(saveState);
  state.current = saveState;
  const waiting = useRef<Array<(saved: boolean) => void>>([]);

  useEffect(() => {
    if (saveState === "saving") return;
    for (const resolve of waiting.current.splice(0)) resolve(saveState === "saved");
  }, [saveState]);

  /** Saves a waiting draft and resolves once it landed: false when it couldn't (held, a conflict, offline). */
  const flush = useCallback((): Promise<boolean> => {
    if (state.current === "saved") return Promise.resolve(true);
    if (state.current === "unsaved") return Promise.resolve(false);
    onSaveNow();
    return new Promise((resolve) => waiting.current.push(resolve));
  }, [onSaveNow]);

  /** Changes the task; true once it's changed. */
  const change = useCallback(
    async (input: UpdateTaskInput): Promise<boolean> => {
      if (!task?.id || busy) return false;
      setBusy(true);
      try {
        if (!(await flush())) {
          toast.error("Your edits aren't saved yet", { description: "Save them, then change the task." });
          return false;
        }
        const tree = session?.tree.getState();
        const baseVersion = (tree ? getNode(tree, node.id)?.version : null) ?? node.version ?? undefined;
        const saved = await update.mutateAsync({ task, input, baseVersion }).catch(() => null);
        if (saved) await syncNode(node.id);
        return Boolean(saved);
      } finally {
        setBusy(false);
      }
    },
    [task, busy, flush, session, node.id, node.version, update, syncNode],
  );

  return { busy, flush, change };
}

export function TaskFileBody(props: TaskFileBodyProps) {
  const { node, value, onChange, onSaveNow, editable, review, reviewing, mode, workspaceId, saveState, hold, sourceLocked = false, sourceNotice } = props;
  const { taskOf, loading, failed, sharesId } = useTaskFiles();
  const task = taskOf(node);
  const { busy, flush, change } = usePropertyChanges(node, workspaceId, task, saveState, onSaveNow);
  // A change to a file that needs fixing rewrites it cleanly. But `PATCH /v1/tasks/:id` changes
  // the file that owns the ID, so a file that shares its ID with another can't be changed here,
  // and the ID's activity isn't this file's.
  const ownsId = Boolean(task?.id) && !(task && sharesId(task));
  const canChange = editable && ownsId;

  // Fix it and Rewind replace the file: a held draft is dropped, any other one is saved first.
  const beforeFix = useCallback(async () => {
    if (hold) {
      filesStore(workspaceId).setDraft(node.id, null);
      return true;
    }
    return flush();
  }, [hold, flush, workspaceId, node.id]);

  const banner = task?.error ? <TaskProblemBanner task={task} beforeChange={beforeFix} /> : null;

  if (mode === "source") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {banner ? <div className="px-10 pt-3.5">{banner}</div> : null}
        {task ? (
          <TaskProperties
            task={task}
            disabled={!canChange || busy}
            onChange={(input) => void change(input)}
            className="px-10 pt-3.5 pb-3"
            leading={task.id ? <span className="pr-1 text-sm font-medium text-muted-foreground">{task.id}</span> : null}
          />
        ) : (
          <PropertiesPlaceholder loading={loading} failed={failed} className="px-10 pt-3.5 pb-3" />
        )}
        <TaskSource value={value} onChange={onChange} onSaveNow={onSaveNow} editable={editable && !sourceLocked} hold={hold} notice={sourceNotice} />
      </div>
    );
  }

  return (
    <TaskPage
      {...props}
      task={task}
      loading={loading}
      failed={failed}
      busy={busy}
      canChange={canChange}
      ownsId={ownsId}
      banner={banner}
      onPropertyChange={change}
      review={review}
      reviewing={reviewing}
    />
  );
}

function PropertiesPlaceholder({ loading, failed, className }: { loading: boolean; failed: boolean; className?: string }) {
  if (loading) {
    return (
      <div className={cn("flex items-center gap-1.5", className)} aria-busy="true" aria-label="Loading the task">
        <Skeleton className="h-7 w-24 rounded-md" />
        <Skeleton className="h-7 w-20 rounded-md" />
        <Skeleton className="h-7 w-28 rounded-md" />
      </div>
    );
  }
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      {failed ? "Couldn't read the task's properties. The description still saves." : "Otterflo hasn't read this task yet."}
    </p>
  );
}

// The page (W71a) ---------------------------------------------------------------------------

/**
 * A task file as a page, as on the task page: the title, the description and the activity under
 * it, and the properties in their own column on the right. A pane narrower than 48rem (a split
 * view) keeps the properties as rows under the title instead.
 */
function TaskPage({
  node,
  workspaceId,
  value,
  onChange,
  onSaveNow,
  editable,
  review,
  reviewing,
  reviewControls,
  live,
  task,
  loading,
  failed,
  busy,
  canChange,
  ownsId,
  banner,
  onPropertyChange,
  slots,
}: TaskFileBodyProps & {
  task: TaskSummary | undefined;
  loading: boolean;
  failed: boolean;
  busy: boolean;
  canChange: boolean;
  /** The file owns its task's ID: the task's activity is this file's. */
  ownsId: boolean;
  banner: ReactNode;
  onPropertyChange: (input: UpdateTaskInput) => Promise<boolean>;
}) {
  const { me } = useActiveWorkspace();
  const [storedPropertiesWidth, setPropertiesWidth] = useStoredState(TASK_PROPERTIES_WIDTH_KEY, TASK_PROPERTIES_WIDTH.default, isNumber);
  const propertiesWidth = clampTaskPropertiesWidth(storedPropertiesWidth);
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

  const shownReview = useMemo(() => descriptionReview(review, parts), [review, parts]);
  const projects = useQuery(projectsQuery(workspaceId));
  const project = task?.projectId ? projects.data?.find((item) => item.id === task.projectId) : undefined;
  const { byId } = useTaskTeams();
  const team = task?.teamId ? byId.get(task.teamId) : undefined;
  const folderPath = project?.path ?? (team ? `/${team.name}` : null);
  const scroller = useRef<HTMLDivElement>(null);
  const taskId = ownsId && task?.id ? task.id : null;

  // The task itself (its design request, reviewer, who started it) and its activity: followed here,
  // unless the page around follows it already (Tasks' header), so a run is streamed once.
  const full = useQuery({ ...taskQuery(workspaceId, taskId ?? ""), enabled: Boolean(taskId) });
  const ownFeed = useActivityFeed(workspaceId, slots?.feed ? null : taskId, slots?.feed ? null : (task?.running?.runId ?? null));
  const feed = slots?.feed ?? ownFeed;
  const now = useNow(15_000);
  const facts = taskId && full.data ? full.data : null;
  const reviewRun = facts ? reviewRunOf(facts, feed.latest) : null;
  const markDone = async () => {
    const done = await onPropertyChange({ status: "done" });
    if (done) toast.success(`${taskId} is done`);
    return done;
  };
  // Overview / Code / Activity (contracts/git-changes.md, G2), while git parity is built (development only):
  // Overview is the page as it was, Code the branch's diff, Activity the activity alone.
  const tabbed = gitPreview() && Boolean(taskId);
  const [tab, setTab] = useState<TaskPageTab>("overview");
  const shownTab: TaskPageTab = tabbed ? tab : "overview";
  const coding = shownTab === "code";

  return (
    <div className="@container flex min-h-0 flex-1">
      <div ref={scroller} className={cn("flex min-h-0 min-w-0 flex-1 flex-col", coding ? "overflow-hidden" : "overflow-y-auto")}>
        {/* The description's own column (page-editor.tsx), so the title lines up with it. */}
        <div className={cn(TASK_FILE_COLUMN, "flex shrink-0 flex-col pt-8")}>
          {banner ? <div className="pb-4">{banner}</div> : null}
          <div className="flex pb-3">
            <TitleInput
              title={task?.title ?? titleFromName(node.name)}
              disabled={!canChange || busy}
              onSave={(title) => void onPropertyChange({ title })}
            />
          </div>
          <div className="border-b border-border pb-3.5 @3xl:hidden">
            {task ? (
              <TaskPropertyRows task={task} disabled={!canChange || busy} onChange={onPropertyChange} />
            ) : (
              <PropertiesPlaceholder loading={loading} failed={failed} className="py-2" />
            )}
          </div>
          {/* An agent's work waiting for review comes first (W18). */}
          {reviewRun && !coding ? (
            <div className="flex flex-col gap-4 pt-2 pb-4">
              <TaskRunReview run={reviewRun} now={now} onMarkDone={markDone} marking={busy} />
            </div>
          ) : null}
        </div>
        {tabbed && taskId ? <TaskTabsBar workspaceId={workspaceId} taskId={taskId} value={tab} onChange={setTab} /> : null}
        {coding && taskId ? <CodeTab workspaceId={workspaceId} taskId={taskId} latestRun={feed.latest ?? null} /> : null}
        {/* With the activity under it, the description is as tall as its text. */}
        <div className={cn("flex shrink-0 flex-col", !taskId && "grow", shownTab !== "overview" && "hidden")}>
          <MarkdownBody
            node={node}
            value={description}
            onChange={onDescription}
            onSaveNow={onSaveNow}
            editable={editable && !busy}
            review={shownReview}
            reviewing={reviewing}
            reviewControls={reviewControls}
            live={live}
            followed={Boolean(taskId)}
          />
        </div>
        {(facts || slots?.below) && shownTab === "overview" ? (
          <div className={cn(TASK_FILE_COLUMN, "flex shrink-0 flex-col gap-4 pb-6")}>
            {facts ? <TaskOwnParts task={facts} live={feed.live} folderPath={folderPath} reviewing={Boolean(reviewRun)} /> : null}
            {slots?.below}
          </div>
        ) : null}
        {taskId && !coding ? (
          <div className={cn(TASK_FILE_COLUMN, "shrink-0 pb-16")}>
            <TaskActivity
              items={feed.activity.data}
              loading={feed.activity.isPending}
              taskId={taskId}
              workspaceId={workspaceId}
              me={me.user.id}
              live={feed.followId ? feed.live : null}
              liveRunId={feed.followId}
              now={now}
              scroller={scroller}
              {...slots?.activityActions}
              className="mt-2 border-t border-border pt-6"
            />
          </div>
        ) : null}
        {/* A design request's Approve and Request changes, for its reviewer (W109). ⌘↵ stays with Start, Mark done or Keep when one shows. */}
        {facts ? <DesignReviewFooter task={facts} shortcuts={!reviewRun && !(reviewing && review?.mine) && !slots?.enterKeyTaken} className={TASK_FILE_COLUMN} /> : null}
      </div>
      {/* Properties, resized by its left edge like the side panel (one width for every task, kept per person). */}
      <div className={cn("hidden shrink-0", !coding && "@3xl:flex")}>
        <ResizeHandle
          label="Resize Properties"
          value={propertiesWidth}
          min={TASK_PROPERTIES_WIDTH.min}
          max={TASK_PROPERTIES_WIDTH.max}
          onResize={(delta) => setPropertiesWidth((previous) => resizeTaskProperties(previous, delta))}
          onReset={() => setPropertiesWidth(TASK_PROPERTIES_WIDTH.default)}
        />
        <div className="min-h-0 overflow-y-auto pt-6" style={{ width: propertiesWidth }}>
          {task ? (
            <TaskPropertiesPanel task={task} project={project} disabled={!canChange || busy} onChange={onPropertyChange} />
          ) : (
            <PropertiesPlaceholder loading={loading} failed={failed} className="px-4 py-2" />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A page's title, 28 bold, edited in place: ↵ or leaving saves (a task's title renames its file,
 * a project's name its folder), Esc puts it back. A long title wraps, so all of it shows; it is still
 * one line of text. `className` sets another size (a project's header).
 */
export function TitleInput({
  title,
  disabled,
  onSave,
  label = "Title",
  maxLength = 200,
  className,
}: {
  title: string;
  disabled: boolean;
  onSave: (title: string) => void;
  label?: string;
  maxLength?: number;
  className?: string;
}) {
  const [draft, setDraft] = useState(title);
  const editing = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing.current) setDraft(title);
  }, [title]);
  useLayoutEffect(() => {
    if (field.current) fitField(field.current, Infinity);
  }, [draft]);
  useEffect(() => {
    const element = field.current;
    return element ? onWidthChange(element, () => fitField(element, Infinity)) : undefined;
  }, []);

  const commit = () => {
    editing.current = false;
    const next = draft.trim();
    if (next && next !== title) onSave(next);
    else setDraft(title);
  };

  return (
    <textarea
      ref={field}
      rows={1}
      aria-label={label}
      value={draft}
      readOnly={disabled}
      maxLength={maxLength}
      onFocus={() => {
        editing.current = true;
      }}
      onChange={(event) => setDraft(event.target.value.replace(/\s*\n\s*/g, " "))}
      onBlur={commit}
      onKeyDown={(event) => {
        // ↵ that picks a word in an input method (Japanese, Chinese) isn't a save.
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          editing.current = false;
          setDraft(title);
          requestAnimationFrame(() => (event.target as HTMLTextAreaElement).blur());
        }
      }}
      className={cn(
        "block w-full min-w-0 resize-none overflow-hidden rounded-md bg-transparent text-[28px] leading-9 break-words font-bold tracking-[-0.02em] text-foreground outline-none placeholder:text-muted-foreground read-only:cursor-default",
        className,
      )}
      placeholder="Untitled"
    />
  );
}

// The raw text (W71b, W71c) -----------------------------------------------------------------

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
        "block w-full resize-none overflow-hidden bg-transparent font-mono text-sm leading-[21px] outline-none selection:bg-primary/25 dark:selection:bg-primary/60 [tab-size:4]",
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
    <div className="min-h-0 flex-1 overflow-y-auto border-t border-border px-10 pt-3.5 pb-24">
      {notice}
      {head ? (
        <div className="mb-3.5 overflow-hidden rounded-md border border-border bg-sidebar">
          <div className="flex h-7 items-center gap-1.5 border-b border-border bg-muted px-2.5 text-xs font-medium text-muted-foreground">
            <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} aria-hidden className="size-[13px]" />
            Properties are edited above
          </div>
          <div className="relative pt-2 pb-2.5">
            {statusLine >= 0 ? (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 border-l-2 border-warning bg-warning/10"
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
              className="relative px-3 text-muted-foreground/80"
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
  );
}

/** W71c: what's wrong, not saved yet, with the fix. */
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
    <div role="alert" className="flex items-center gap-2 border-l-2 border-warning bg-warning/10 py-1.5 pr-2 pl-3">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 text-xs font-medium text-warning">{message} · not saved yet</span>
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

/** The task page's tabs (G2), with the Code tab's file count once the branch is read. */
function TaskTabsBar({ workspaceId, taskId, value, onChange }: { workspaceId: string; taskId: string; value: TaskPageTab; onChange: (tab: TaskPageTab) => void }) {
  const codeCount = useCodeTabCount(workspaceId, taskId);
  return <TaskPageTabs value={value} onChange={onChange} codeCount={codeCount} />;
}
