import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import {
  Calendar03Icon,
  HistoryIcon,
  HugeiconsIcon,
  AgentSparkleIcon,
  PencilEdit02Icon,
  Tag01Icon,
  Tick02Icon,
  UserIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { TASK_PRIORITIES, TASK_STATUSES, taskPriorityLabels, taskStatusLabels, type TaskPriority, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { agentDisplayName } from "@/lib/agents";
import { useWaitingCards } from "@/features/chats/card-clicks";
import { MentionMarkdown } from "@/features/chats/chat-markdown";
import { KnowledgeNoteLine, useKnowledgeNotes, type KnowledgeNote } from "@/features/chats/knowledge-notes";
import { PlanCard } from "@/features/chats/plan-card";
import { readPlanCard, type PlanApproval } from "@/features/chats/plan-text";
import type { ApprovalDecision } from "@/features/chats/run-types";
import { useFollowEnd } from "./follow-end";
import { firstName, formatDay, timeAgo } from "./format";
import { activityQuery, taskKeys, useAddComment, useAnswerApproval } from "./queries";
import { ApprovalCard, RunCard } from "./run-card";
import { isGitPush } from "@/features/github/push-body";
import { TaskGitPushCard, TaskRunGithub } from "@/features/github/task-code";
import { PluginApprovalCard, type PluginDecision } from "@/features/plugins/approval-card";
import { fixNote, wasFixed } from "./task-fixes";
import { isTaskDecision, TaskDecisionCard } from "@/features/swarms/task-decision-card";
import { agentWho, leadStartLine, readLead } from "@/features/swarms/activity";
import { startedByText } from "@/features/swarms/words";
import { useRunEvents, type RunApproval, type RunView } from "./run-events";
import { AgentTile, PersonMark } from "./task-bits";
import { latestRun } from "./task-display";
import type { ActivityAuthor, ActivityItem, AuthorRef, Change, Run } from "./types";

/*
 * A task's activity (W16–W18): who created it, comments, what changed in each version, and
 * agent runs as cards, oldest first. It sits under the task's description, Linear-style, on the
 * task page and in a task file in Files, with the comment box at its end.
 */

const isStatus = (value: unknown): value is TaskStatus => typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
const isPriority = (value: unknown): value is TaskPriority =>
  typeof value === "string" && (TASK_PRIORITIES as readonly string[]).includes(value);

function refName(value: unknown): string | null {
  if (value && typeof value === "object" && "name" in value && typeof (value as { name: unknown }).name === "string") {
    const ref = value as { type?: string; id?: string; name: string };
    return ref.type === "agent" ? agentDisplayName(ref) : firstName(ref.name);
  }
  return null;
}

const labelList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** One sentence per changed field, in the order people care about. Rank moves say nothing. */
export function describeChange(change: Change): { text: string; icon: ReactNode } | null {
  switch (change.field) {
    case "status":
      return isStatus(change.to)
        ? { text: `moved it to ${taskStatusLabels[change.to]}`, icon: <TaskStatusIcon status={change.to} className="size-3.5" /> }
        : null;
    case "priority":
      if (!isPriority(change.to)) return null;
      return change.to === "none"
        ? { text: "removed the priority", icon: <TaskPriorityIcon priority="medium" className="size-3.5" /> }
        : { text: `set priority to ${taskPriorityLabels[change.to]}`, icon: <TaskPriorityIcon priority={change.to} className="size-3.5" /> };
    case "assignee": {
      const name = refName(change.to);
      return { text: name ? `assigned it to ${name}` : "unassigned it", icon: iconOf(UserIcon) };
    }
    case "labels": {
      const before = labelList(change.from);
      const after = labelList(change.to);
      const added = after.filter((label) => !before.includes(label));
      const removed = before.filter((label) => !after.includes(label));
      const text =
        added.length && !removed.length
          ? `added ${added.length === 1 ? "the label" : "labels"} ${added.join(", ")}`
          : removed.length && !added.length
            ? `removed ${removed.length === 1 ? "the label" : "labels"} ${removed.join(", ")}`
            : "changed the labels";
      return { text, icon: iconOf(Tag01Icon) };
    }
    case "due":
      return typeof change.to === "string"
        ? { text: `set the due date to ${formatDay(change.to)}`, icon: iconOf(Calendar03Icon) }
        : { text: "cleared the due date", icon: iconOf(Calendar03Icon) };
    case "title":
      return typeof change.to === "string" ? { text: `renamed it to “${change.to}”`, icon: iconOf(PencilEdit02Icon) } : null;
    case "description":
      return { text: "edited the description", icon: iconOf(PencilEdit02Icon) };
    case "id":
      return typeof change.to === "string" ? { text: `gave it the ID ${change.to}`, icon: iconOf(PencilEdit02Icon) } : null;
    default:
      return null;
  }
}

function iconOf(icon: IconSvgElement) {
  return <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />;
}

const FIELD_ORDER = ["status", "title", "assignee", "priority", "labels", "due", "description", "id"];

/** A version made with "Fix it" (W73b): "fixed the file · status back to In progress". */
function fixedLine(item: ActivityItem, note: string | null): { text: string; icon: ReactNode } {
  const status = item.changes?.find((change) => change.field === "status")?.to;
  const back = note
    ? ` · ${note}`
    : typeof status === "string" && status in taskStatusLabels
      ? ` · status back to ${taskStatusLabels[status as TaskStatus]}`
      : "";
  return {
    text: `fixed the file${back}`,
    icon: <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />,
  };
}

/** What a version says. Agents' versions name the move only (the run card tells the rest). */
function versionLine(item: ActivityItem, fixed: { note: string | null } | null = null): { text: string; icon: ReactNode } | null {
  if (fixed) return fixedLine(item, fixed.note);
  if (item.restoredFrom) return { text: `rewound it to version ${item.restoredFrom}`, icon: iconOf(HistoryIcon) };
  if (item.changes === null || item.changes === undefined) return { text: "changed the task", icon: iconOf(PencilEdit02Icon) };
  const changes = [...item.changes]
    .filter((change) => change.field !== "rank")
    .sort((a, b) => FIELD_ORDER.indexOf(a.field) - FIELD_ORDER.indexOf(b.field));
  const shown = item.by.agent && changes.some((change) => change.field === "status") ? changes.filter((change) => change.field === "status") : changes;
  const parts = shown.map(describeChange).filter((part): part is { text: string; icon: ReactNode } => part !== null);
  if (parts.length === 0) return null;
  const text = parts.length === 1 ? parts[0]!.text : `${parts.slice(0, -1).map((part) => part.text).join(", ")} and ${parts[parts.length - 1]!.text}`;
  return { text, icon: parts[0]!.icon };
}

/** The move a run's start makes (In progress, assigned to the agent): the run line says it already. */
function isRunStart(item: ActivityItem, runs: readonly ActivityItem[]): boolean {
  if (item.type !== "version" || !item.by.agent || !item.changes?.length) return false;
  if (!item.changes.every((change) => ["status", "assignee", "rank"].includes(change.field))) return false;
  const startsWork = item.changes.some((change) => change.field === "status" && change.to === "in_progress");
  if (!startsWork) return false;
  const at = new Date(item.at).getTime();
  return runs.some((run) => run.run?.agent.id === item.by.agent?.id && Math.abs(new Date(run.at).getTime() - at) < 60_000);
}

/** A fix run's version: "Fixed by Otterflo for Alex Morgan". */
export function fixedByLine(by: AuthorRef): string {
  return by.agent ? `Fixed by ${agentDisplayName(by.agent)} for ${by.name}` : `Fixed by ${by.name}`;
}

function actor(by: AuthorRef): string {
  return by.agent ? agentDisplayName(by.agent) : firstName(by.name);
}

/** A comment's author: "OpenCode, started by Claude Code for Alex" for an agent another agent started (features/swarms). */
function commentAuthor(by: ActivityAuthor): string {
  if (!by.agent) return by.name;
  const lead = readLead(by.lead);
  return lead ? startedByText(actor(by), lead.name, firstName(by.name)) : `${actor(by)} for ${firstName(by.name)}`;
}

/**
 * A task's activity and the run to follow in it: the one running, else the newest, replayed for
 * its steps. A run that just started shows without waiting for the next refresh.
 */
export function useActivityFeed(workspaceId: string, taskId: string | null, runningId: string | null) {
  const queryClient = useQueryClient();
  const activity = useQuery({ ...activityQuery(workspaceId, taskId ?? ""), enabled: Boolean(taskId) });
  const latest = latestRun(activity.data);
  const followId = runningId ?? latest?.id ?? null;
  const live = useRunEvents(followId, () => {
    void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
  });

  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!runningId || seen.current === runningId) return;
    if (activity.data && !activity.data.some((item) => item.run?.id === runningId)) {
      seen.current = runningId;
      void activity.refetch();
    }
  }, [runningId, activity.data]);

  return { activity, latest, followId, live };
}

/** A task's activity and the run it follows (`useActivityFeed`). */
export type ActivityFeed = ReturnType<typeof useActivityFeed>;

/**
 * The activity under a task's description: "Activity", then what happened, oldest first, then
 * the comment box. It scrolls with the page: `scroller` is the page's column, kept at its end
 * while the person is there, following an agent at work.
 */
export function TaskActivity({
  items,
  loading,
  taskId,
  workspaceId,
  me,
  live,
  liveRunId,
  now,
  scroller,
  onRetry,
  onMoveBack,
  onStartAgain,
  starting,
  className,
}: {
  items: readonly ActivityItem[] | undefined;
  loading: boolean;
  taskId: string;
  workspaceId: string;
  me: string;
  /** Events of the run being followed (`liveRunId`). */
  live: RunView | null;
  liveRunId: string | null;
  now: Date;
  /** The page's scrolling column. */
  scroller: RefObject<HTMLElement | null>;
  onRetry?: () => void;
  onMoveBack?: () => void;
  /** Starts the newest run again the same way, after its remote runner ended it (W103). */
  onStartAgain?: (run: Run) => void;
  /** Start again is on its way. */
  starting?: boolean;
  className?: string;
}) {
  const runs = (items ?? []).filter((item) => item.type === "run");
  // Only the oldest version is the task's creation; a later one can list no changes too (a slip
  // that made a field unreadable, or a fix that rewrote only that).
  const firstVersion = (items ?? []).find((item) => item.type === "version");
  const latestRunId = runs[runs.length - 1]?.run?.id ?? null;
  const count = items?.length ?? 0;
  // What Otterflo remembered and the skills agents saved in this task's work (features/chats/knowledge-notes.tsx).
  const notes = useKnowledgeNotes({ taskId, workspaceId }, Boolean(liveRunId));
  const noteGroups = notesByItem(items ?? [], notes);

  // New activity lands at the end, above the comment box: the page stays there if the person is.
  useFollowEnd(scroller, `${count}:${live?.approvals.length ?? 0}:${live?.steps.length ?? 0}`);
  // A click meant for one card never answers the one that takes its place.
  const { onClickCapture } = useWaitingCards((live?.approvals ?? []).filter((approval) => !approval.resolved));

  return (
    <section aria-label="Activity" onClickCapture={onClickCapture} className={cn("flex flex-col gap-4", className)}>
      <h2 className="text-sm font-semibold text-foreground">Activity</h2>
      {loading ? (
        <>
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-4 w-44" />
        </>
      ) : null}
      {noteGroups.before.map((note) => (
        <KnowledgeNoteLine key={note.key} workspaceId={workspaceId} item={note} />
      ))}
      {(items ?? []).map((item, index) => withLines(noteGroups.after.get(index), workspaceId, (() => {
        if (item.type === "comment" && item.comment) {
          return (
            <div key={`comment-${item.comment.id}`} className="flex items-start gap-2">
              <PersonMark name={item.by.name} size={20} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex h-5 items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{commentAuthor(item.by)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(item.at, now)}</span>
                </div>
                {/* Markdown, the files and tasks it names as links, with the line breaks people type (⇧↵) kept. */}
                <MentionMarkdown
                  text={item.comment.content}
                  className="gap-2 rounded-lg border border-border bg-muted px-2.5 py-2 [overflow-wrap:anywhere] [&_p]:whitespace-pre-line"
                />
              </div>
            </div>
          );
        }
        if (item.type === "run" && item.run) {
          return (
            <RunItem
              key={`run-${item.run.id}`}
              item={item}
              run={item.run}
              live={item.run.id === liveRunId ? live : null}
              me={me}
              now={now}
              workspaceId={workspaceId}
              onRetry={item.run.id === latestRunId ? onRetry : undefined}
              onMoveBack={item.run.id === latestRunId ? onMoveBack : undefined}
              onStartAgain={item.run.id === latestRunId && onStartAgain ? () => onStartAgain(item.run!) : undefined}
              starting={starting}
              taskId={taskId}
              latest={item.run.id === latestRunId}
            />
          );
        }
        if (item.type === "version") {
          if (isRunStart(item, runs)) return null;
          // A Fix with agent run's edit (contracts/agent-runs.md): "Fixed by Otterflo for Alex Morgan".
          if (item.fixed && item.by.agent) {
            return (
              <EventLine
                key={`version-${item.version ?? index}-${index}`}
                mark={<HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />}
                who={fixedByLine(item.by)}
                text=""
                at={timeAgo(item.at, now)}
              />
            );
          }
          // A fix may list no changes (it rewrote only what didn't read): it isn't the first version.
          const fixed = wasFixed(workspaceId, taskId, item.version) ? { note: fixNote(workspaceId, taskId, item.version) } : null;
          const unchanged = item.changes !== null && item.changes !== undefined && item.changes.length === 0 && !item.restoredFrom;
          const created = !fixed && unchanged && item === firstVersion;
          const line = created
            ? { text: "created the task", icon: null }
            : !fixed && unchanged
              ? { text: "edited the file", icon: iconOf(PencilEdit02Icon) }
              : versionLine(item, fixed);
          if (!line) return null;
          return (
            <EventLine
              key={`version-${item.version ?? index}-${index}`}
              mark={line.icon ?? (item.by.agent ? <AgentTile size="sm" /> : <PersonMark name={item.by.name} size={20} />)}
              who={item.by.agent ? agentWho(actor(item.by), readLead(item.by.lead)) : actor(item.by)}
              text={line.text}
              at={timeAgo(item.at, now)}
            />
          );
        }
        return null;
      })(), index))}
      {!loading && count === 0 && notes.length === 0 ? <p className="text-xs text-muted-foreground">Nothing yet.</p> : null}
      <CommentComposer workspaceId={workspaceId} taskId={taskId} />
    </section>
  );
}

/** Each line placed after the last activity item that came before it (or before them all). */
export function notesByItem<N extends { at: string }>(items: readonly { at: string }[], notes: readonly N[]): { before: N[]; after: Map<number, N[]> } {
  const before: N[] = [];
  const after = new Map<number, N[]>();
  for (const note of [...notes].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    let index = -1;
    for (let i = 0; i < items.length; i++) if (Date.parse(items[i]!.at) <= Date.parse(note.at)) index = i;
    if (index === -1) before.push(note);
    else after.set(index, [...(after.get(index) ?? []), note]);
  }
  return { before, after };
}

/** An activity item, then its memory and skill lines. */
function withLines(lines: readonly KnowledgeNote[] | undefined, workspaceId: string, node: ReactNode, index: number): ReactNode {
  if (!lines?.length) return node;
  return (
    <Fragment key={`with-lines-${index}`}>
      {node}
      {lines.map((note) => (
        <KnowledgeNoteLine key={note.key} workspaceId={workspaceId} item={note} />
      ))}
    </Fragment>
  );
}

function EventLine({ mark, who, text, at }: { mark: ReactNode; who: string; text: string; at: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center">{mark}</span>
      <span className="min-w-0 flex-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{who}</span> {text}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">{at}</span>
    </div>
  );
}

function RunItem({
  item,
  run,
  live,
  me,
  now,
  workspaceId,
  onRetry,
  onMoveBack,
  onStartAgain,
  starting,
  taskId,
  latest,
}: {
  item: ActivityItem;
  run: Run;
  live: RunView | null;
  me: string;
  now: Date;
  workspaceId: string;
  onRetry?: () => void;
  onMoveBack?: () => void;
  onStartAgain?: () => void;
  starting?: boolean;
  taskId: string;
  /** The task's newest run: GitHub's news about its branch shows under it (W115b). */
  latest: boolean;
}) {
  const forMe = run.startedBy.userId === me;
  const asking = forMe ? (live?.approvals ?? []).filter((approval) => !approval.resolved && approval.requestedFor.userId === me) : [];
  // An agent another agent started: "Claude Code started OpenCode for Alex" (features/swarms).
  const lead = readLead(item.by.lead);
  const start = lead ? leadStartLine(lead, agentDisplayName(run.agent), item.by.name) : null;
  return (
    <>
      <EventLine
        mark={start ? <AgentTile size="sm" /> : <PersonMark name={item.by.name} size={20} />}
        who={start ? start.who : firstName(item.by.name)}
        text={start ? start.text : `started ${agentDisplayName(run.agent)}`}
        at={timeAgo(item.at, now)}
      />
      <RunCard run={run} live={live} me={me} now={now} onRetry={onRetry} onMoveBack={onMoveBack} onStartAgain={onStartAgain} starting={starting} />
      {asking.map((approval) => {
        // A plan from a run started plan first: the chat's plan card, with Approve plan, Change plan and Cancel.
        const plan = readPlanCard(approval);
        if (plan) return <TaskPlanCard key={approval.id} approval={plan} agentName={agentDisplayName(run.agent)} viewerId={me} workspaceId={workspaceId} />;
        // A write to an app account (W125) shows what goes out: Send, Edit the draft, Not now.
        return approval.plugin ? (
          <TaskPluginApprovalCard key={approval.id} approval={approval} agentName={agentDisplayName(run.agent)} viewerId={me} workspaceId={workspaceId} />
        ) : // A push to GitHub (W115a) has its own card: the branch, its commits, Push and open.
        isGitPush(approval.tool) ? (
          <TaskGitPushCard key={approval.id} approval={approval} run={run} workspaceId={workspaceId} taskId={taskId} />
        ) : // An agent asking with buttons, or to merge (features/swarms).
        isTaskDecision(approval) ? (
          <TaskDecisionCard key={approval.id} approval={approval} agent={run.agent} agentName={agentDisplayName(run.agent)} viewerId={me} workspaceId={workspaceId} />
        ) : (
          <ApprovalCard key={approval.id} approval={approval} run={run} agentName={agentDisplayName(run.agent)} workspaceId={workspaceId} now={now} />
        );
      })}
      {latest ? <TaskRunGithub workspaceId={workspaceId} taskId={taskId} run={run} live={live} now={now} /> : null}
    </>
  );
}

/** "Write a comment": ↵ posts, ⇧↵ adds a line. */
function CommentComposer({ workspaceId, taskId }: { workspaceId: string; taskId: string }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const add = useAddComment(workspaceId, taskId);
  const send = () => {
    const content = text.trim();
    if (!content || add.isPending) return;
    add.mutate(content, {
      onSuccess: () => {
        setText("");
        // The new comment lands above the box: keep the box in view, under it.
        requestAnimationFrame(() => box.current?.scrollIntoView({ block: "nearest" }));
      },
    });
  };
  return (
    <div className="flex min-h-9 items-end gap-2 rounded-lg border border-border bg-background pr-1.5 pl-3 transition-colors focus-within:border-border-focus">
      <textarea
        ref={box}
        rows={1}
        value={text}
        aria-label="Write a comment"
        placeholder="Write a comment"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          // ⌘↵ sends too, rather than reaching the page's main action.
          event.preventDefault();
          event.stopPropagation();
          send();
        }}
        className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
      />
      <Kbd aria-hidden variant="quiet" size="sm" className={cn("mb-2.5", add.isPending && "opacity-50")}>
        ↵
      </Kbd>
    </div>
  );
}

/** A plan card in a task's activity (features/chats/plan-card.tsx): the answer goes to `POST /v1/approvals/:id`; Cancel ends the run. */
function TaskPlanCard({ approval, agentName, viewerId, workspaceId }: { approval: PlanApproval; agentName: string; viewerId: string; workspaceId: string }) {
  const answer = useAnswerApproval(workspaceId);
  const [sent, setSent] = useState<ApprovalDecision | undefined>(undefined);
  const [changing, setChanging] = useState(false);
  return (
    <PlanCard
      approval={approval}
      agentName={agentName}
      viewerId={viewerId}
      deciding={sent}
      changing={changing}
      onChangingChange={setChanging}
      onDecide={(decision, message, options) => {
        setSent(decision);
        answer.mutate({ approvalId: approval.id, decision, message, cancel: options?.cancel }, { onError: () => setSent(undefined) });
      }}
      className="w-full"
    />
  );
}

/** W125's card in a task's activity: the answer goes to `POST /v1/approvals/:id`, with the edits. */
function TaskPluginApprovalCard({ approval, agentName, viewerId, workspaceId }: { approval: RunApproval; agentName: string; viewerId: string; workspaceId: string }) {
  const answer = useAnswerApproval(workspaceId);
  const [sent, setSent] = useState<PluginDecision | undefined>(undefined);
  if (!approval.plugin) return null;
  return (
    <PluginApprovalCard
      approval={{ ...approval, plugin: approval.plugin }}
      agentName={agentName}
      viewerId={viewerId}
      deciding={sent}
      onDecide={(decision, inputs) => {
        setSent(decision);
        answer.mutate({ approvalId: approval.id, decision, inputs }, { onError: () => setSent(undefined) });
      }}
      className="w-full"
    />
  );
}
