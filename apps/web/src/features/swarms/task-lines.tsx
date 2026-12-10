import { useQuery } from "@tanstack/react-query";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { HierarchySquare01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { OpenLink } from "@/shell/open-link";
import { activityQuery } from "@/features/tasks/queries";
import type { Task, TaskSummary } from "@/features/tasks/types";
import { leadRunQuery, tasksOfQuery } from "./api";
import { runSwarmFields } from "./parse";
import { startedFromPlace } from "./words";

/*
 * A task's place in a tree of agents ("What people see", a helper's task page): a subagent's task
 * says "Started from DEV-12" (or "Started from a chat for Alex Morgan") with its lead's agent and
 * state, in its Properties panel; a task lead's page lists "Subagents it started", their tasks with
 * their states, under its description. The tasks themselves are ordinary tasks, on the board
 * like any.
 */

type Data = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/** A task's `helperOf` and `parent` (contracts/agent-swarms.md, "REST", Task); null for a task no lead started. */
export interface HelperOf {
  /** The agent's own newest run on the task. */
  runId: string | null;
  leadAgent: string | null;
  leadTaskId: string | null;
  /** The person its agents work for: "a chat run for Alex Morgan". */
  startedFor: string | null;
  parent: { id: string; title: string } | null;
}

export function helperOfTask(task: object): HelperOf | null {
  const data = task as Data;
  const of = data.helperOf && typeof data.helperOf === "object" ? (data.helperOf as Data) : null;
  const parent = data.parent && typeof data.parent === "object" ? (data.parent as Data) : null;
  const parentId = str(parent?.id);
  if (!of && !parentId) return null;
  const lead = of?.leadAgent;
  return {
    runId: str(of?.runId),
    leadAgent: str(lead) ?? (lead && typeof lead === "object" ? str((lead as Data).name) : null),
    leadTaskId: str(of?.leadTaskId) ?? parentId,
    startedFor: str(of?.startedFor) ?? (of?.startedFor && typeof of.startedFor === "object" ? str((of.startedFor as Data).name) : null),
    parent: parentId ? { id: parentId, title: str(parent?.title) ?? "" } : null,
  };
}

/** A lead's state in a word, for its subagents' tasks. */
export function leadStateWord(status: string | null | undefined): string | null {
  switch (status) {
    case "queued":
      return "Starting";
    case "running":
      return "Working";
    case "waiting_approval":
      return "Waiting for its person";
    case "waiting_helpers":
      return "Waiting for its subagents";
    case "finished":
      return "Done";
    case "failed":
      return "Failed";
    case "stopped":
      return "Stopped";
    default:
      return null;
  }
}

/**
 * "Started from" in an agent's task's Properties panel: the lead's task ("DEV-12", with its
 * title) or "a chat for Alex Morgan", then the lead's agent and its state. Plain text, like
 * "Created by": nobody changes it.
 */
export function StartedFromView({ of, leadState, className }: { of: HelperOf; leadState: string | null; className?: string }) {
  const working = leadState === "Working" || leadState === "Waiting for its subagents";
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 text-xs text-muted-foreground", className)}>
      <span>Started from</span>
      <span className="flex min-w-0 items-center gap-1.5">
        <HugeiconsIcon icon={HierarchySquare01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        {of.leadTaskId ? (
          // Where it opens from the panel's place (shell/open-item.ts): its task page in Files, else Tasks.
          <OpenLink item={{ kind: "task", id: of.leadTaskId, title: of.parent?.title ?? null }} className="shrink-0 text-foreground outline-none hover:underline focus-visible:underline">
            {of.leadTaskId}
          </OpenLink>
        ) : (
          <span className="truncate text-foreground">{startedFromPlace(of)}</span>
        )}
        {of.parent?.title ? <span className="truncate">{of.parent.title}</span> : null}
      </span>
      {/*
        The lead's agent and its state, under the task (past the 14px icon and its gap). A long
        state wraps whole; a working lead's sea stands between the two, so no dot is left hanging.
      */}
      {of.leadAgent || leadState ? (
        <span className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 pl-5">
          {of.leadAgent ? <span className="min-w-0 truncate">{of.leadAgent}</span> : null}
          {of.leadAgent && leadState && !working ? <span className="shrink-0">·</span> : null}
          {leadState ? (
            <span className={cn("flex shrink-0 items-center gap-1 whitespace-nowrap", working ? "text-tint-foreground" : "")}>
              {working ? <HalftoneSea state="working" size="glyph" /> : null}
              {leadState}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/**
 * "Started from DEV-12" on an agent's task, with its lead's agent and state. `helperOf.runId` is
 * the agent's own run; its `helper.lead` names the lead's run, whose status is the lead's state.
 * Nothing for a task no lead started.
 */
export function StartedFromLine({ task, className }: { task: object; className?: string }) {
  const of = helperOfTask(task);
  const own = useQuery({ ...leadRunQuery(of?.runId ?? ""), enabled: Boolean(of?.runId) });
  const leadRunId = own.data ? runSwarmFields(own.data).helper?.lead.runId : null;
  const lead = useQuery({ ...leadRunQuery(leadRunId ?? ""), enabled: Boolean(leadRunId) });
  if (!of) return null;
  return <StartedFromView of={of} leadState={leadStateWord(lead.data?.status)} className={className} />;
}

/** How an agent's task is doing: working while its run goes, else its status. */
export function agentTaskState(task: TaskSummary): { label: string; working: boolean; waiting: boolean } {
  if (task.running) {
    const status = task.lastRun?.status as string | undefined;
    if (status === "waiting_approval") return { label: "Needs you", working: true, waiting: true };
    if (status === "queued") return { label: "Starting", working: false, waiting: false };
    if (status === "waiting_helpers") return { label: "Waiting for its subagents", working: true, waiting: false };
    return { label: "Working", working: true, waiting: false };
  }
  if (task.status === "in_review") return { label: "Ready for review", working: false, waiting: false };
  const last = task.lastRun?.status;
  if (task.status !== "done" && task.status !== "canceled" && (last === "failed" || last === "stopped")) {
    return { label: last === "failed" ? "Failed" : "Stopped", working: false, waiting: false };
  }
  return { label: taskStatusLabels[task.status ?? "todo"], working: false, waiting: false };
}

export function AgentsItStartedView({ tasks }: { tasks: readonly TaskSummary[] }) {
  if (tasks.length === 0) return null;
  return (
    <section aria-label="Subagents it started" className="flex w-full max-w-[640px] flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <h2 className="text-sm font-semibold text-foreground">Subagents it started</h2>
        <span className="text-sm text-muted-foreground tabular-nums">{tasks.length}</span>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-xl border border-border">
        {tasks.map((task) => {
          const state = agentTaskState(task);
          return (
            <li key={task.id ?? task.path} className="flex h-9 items-center gap-2.5 border-b border-border px-3 last:border-b-0">
              <TaskStatusIcon status={task.status ?? "todo"} className="size-3.5 shrink-0" />
              <span className="w-16 shrink-0 truncate text-xs text-muted-foreground tabular-nums">{task.id}</span>
              {task.id ? (
                <OpenLink
                  item={{ kind: "task", id: task.id, title: task.title, file: task.nodeId ? { id: task.nodeId, name: task.path.split("/").pop() ?? null } : undefined }}
                  className="min-w-0 flex-1 truncate text-sm text-foreground outline-none hover:underline focus-visible:underline"
                >
                  {task.title}
                </OpenLink>
              ) : (
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{task.title}</span>
              )}
              <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", state.waiting ? "font-medium text-warning" : state.working ? "text-tint-foreground" : "text-muted-foreground")}>
                {state.working ? <HalftoneSea state="working" size="glyph" /> : null}
                {state.label}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "Subagents it started" on a task lead's page: read only once one of its runs started subagents. */
export function AgentsItStarted({ task }: { task: Task }) {
  const { workspace } = useActiveWorkspace();
  const activity = useQuery({ ...activityQuery(workspace.id, task.id ?? ""), enabled: false });
  const leads = Boolean(activity.data?.some((item) => item.run && runSwarmFields(item.run).swarm));
  const tasks = useQuery({ ...tasksOfQuery(workspace.id, task.id ?? ""), enabled: leads && Boolean(task.id) });
  return <AgentsItStartedView tasks={tasks.data ?? []} />;
}
