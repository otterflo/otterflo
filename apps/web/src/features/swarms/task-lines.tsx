import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { factLook } from "@otterflo/ui/components/fact";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { OpenItem } from "@/shell/open-item";
import { OpenLink } from "@/shell/open-link";
import { useOpenItem } from "@/shell/use-open-item";
import { openHere } from "@/features/chats/item-cards/item-card";
import { activityQuery } from "@/features/tasks/queries";
import type { Task, TaskSummary } from "@/features/tasks/types";
import { leadRunQuery, tasksOfQuery } from "./api";
import { runSwarmFields } from "./parse";
import { startedFromPlace, waitsText } from "./words";

/*
 * A task's place in a tree of agents ("What people see", a helper's task page): a subagent's task
 * says "Started from DEV-12" (or "Started from a chat for Alex Morgan") with its lead's agent and
 * state, among its facts; a task lead's page lists "Subagents it started", their tasks with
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
 * Where a subagent's task came from, as one of the facts about it: the lead's task ("DEV-12", with its
 * title) or "a chat for Alex Morgan", then the lead's agent and its state in quiet words. Nobody changes it.
 */
export function StartedFromView({ of, leadState, onOpen }: { of: HelperOf; leadState: string | null; onOpen?: () => void }) {
  const lead = [of.leadAgent, leadState].filter(Boolean).join(" · ");
  // A task without its title is in a folder the reader can't open: its ID is all there is to say.
  const closed = of.parent !== null && !of.parent.title;
  return (
    <span className="flex min-w-0 flex-col items-start">
      {of.leadTaskId && !closed ? (
        // It opens where the reader is (shell/open-item.ts): the lead's page in Tasks, its file's in Files.
        <OpenLink item={{ kind: "task", id: of.leadTaskId, title: of.parent?.title ?? null }} onOpen={onOpen} className={factLook({ wrap: true })}>
          <span className="shrink-0 py-0.5 text-muted-foreground tabular-nums">{of.leadTaskId}</span>
          <bdi className="min-w-0 py-0.5 wrap-anywhere">{of.parent?.title}</bdi>
        </OpenLink>
      ) : (
        <span className="inline-block first-letter:uppercase">{startedFromPlace(of)}</span>
      )}
      {lead ? <span className="text-muted-foreground">{lead}</span> : null}
    </span>
  );
}

/**
 * The same, asked for: `helperOf.runId` is the subagent's own run, whose `helper.lead` names the lead's
 * run, and that one's status is the lead's state. Nothing for a task no lead started.
 */
export function StartedFrom({ task, onOpen }: { task: object; onOpen?: () => void }) {
  const of = helperOfTask(task);
  const own = useQuery({ ...leadRunQuery(of?.runId ?? ""), enabled: Boolean(of?.runId) });
  const leadRunId = own.data ? runSwarmFields(own.data).helper?.lead.runId : null;
  const lead = useQuery({ ...leadRunQuery(leadRunId ?? ""), enabled: Boolean(leadRunId) });
  if (!of) return null;
  return <StartedFromView of={of} leadState={leadStateWord(lead.data?.status)} onOpen={onOpen} />;
}

/** How a subagent's task is doing, for its card. `label` is null while its agent works: the dots say so. */
export interface AgentTaskState {
  label: string | null;
  tone: "gray" | "amber" | "red";
  /** Dots that move, dots that lie still, or the task's own icon. */
  mark: "moving" | "still" | "status";
}

/** Its agent's state while that goes, else the task's. `me`: only who started it is waited for. */
export function agentTaskState(task: TaskSummary, me: string): AgentTaskState {
  const last = task.lastRun?.status;
  if (task.running) {
    if (last === "waiting_approval") {
      const mine = task.startedBy?.id === me;
      return { label: waitsText({ name: task.running.startedFor, isViewer: mine }), tone: mine ? "amber" : "gray", mark: mine ? "moving" : "still" };
    }
    if (last === "queued") return { label: "Starting", tone: "gray", mark: "still" };
    return { label: null, tone: "gray", mark: "moving" };
  }
  const settled = task.status === "in_review" || task.status === "done" || task.status === "canceled";
  if (!settled && last === "failed") return { label: "Failed", tone: "red", mark: "status" };
  if (!settled && last === "stopped") return { label: "Stopped", tone: "gray", mark: "status" };
  return { label: taskStatusLabels[task.status ?? "todo"], tone: "gray", mark: "status" };
}

export interface AgentsItStartedViewProps {
  tasks: readonly TaskSummary[];
  me: string;
  /** Where a task opens from here. */
  linkOf?: (task: TaskSummary) => { href: string; onOpen: () => void };
}

export function AgentsItStartedView({ tasks, me, linkOf }: AgentsItStartedViewProps) {
  const id = useId();
  if (tasks.length === 0) return null;
  return (
    <section aria-labelledby={id} className="flex w-full min-w-0 flex-col gap-2">
      <SectionTitle id={id} note={tasks.length}>
        Subagents it started
      </SectionTitle>
      <ul className="flex min-w-0 flex-col gap-2">
        {tasks.map((task) => {
          const { label, tone, mark } = agentTaskState(task, me);
          const link = task.id ? linkOf?.(task) : undefined;
          return (
            <li key={task.id ?? task.path} className="min-w-0">
              <ThingCard
                icon={mark === "moving" ? <WorkingDots label={label ? "" : "Working"} /> : mark === "still" ? <HalftoneSea state="done" size="dots" /> : <TaskStatusIcon status={task.status ?? "todo"} />}
                title={task.title}
                note={task.id}
                tags={label ? <Tag tone={tone}>{label}</Tag> : undefined}
                render={link ? <a href={link.href} onClick={(event) => openHere(event, link.onOpen)} /> : undefined}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "Subagents it started" on a task lead's page: read only once one of its runs started subagents. */
export function AgentsItStarted({ task }: { task: Task }) {
  const { me, workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const activity = useQuery({ ...activityQuery(workspace.id, task.id ?? ""), enabled: false });
  const leads = Boolean(activity.data?.some((item) => item.run && runSwarmFields(item.run).swarm));
  const tasks = useQuery({ ...tasksOfQuery(workspace.id, task.id ?? ""), enabled: leads && Boolean(task.id) });
  const linkOf = (each: TaskSummary) => {
    const item: OpenItem = { kind: "task", id: each.id!, title: each.title, file: each.nodeId ? { id: each.nodeId, name: each.path.split("/").pop() ?? null } : undefined };
    return { href: opener.href(item), onOpen: () => opener.open(item) };
  };
  return <AgentsItStartedView tasks={tasks.data ?? []} me={me.user.id} linkOf={linkOf} />;
}
