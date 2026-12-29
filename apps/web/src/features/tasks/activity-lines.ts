import { TASK_PRIORITIES, TASK_STATUSES, taskPriorityLabels, taskStatusLabels, type TaskAssignee, type TaskPriority, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { approvalLabel } from "@/features/chats/approval-text";
import type { KnowledgeNote } from "@/features/chats/knowledge-notes";
import type { Approval } from "@/features/chats/run-types";
import { agentWho, leadStartLine, readLead } from "@/features/swarms/activity";
import { startedByText } from "@/features/swarms/words";
import { agentDisplayName } from "@/lib/agents";
import { formatDay, plural } from "./format";
import { furthestStatus, isGoing, type RunView } from "./run-events";
import { shortName } from "./task-display";
import type { ActivityAuthor, ActivityItem, Change, Comment, Run, RunStatus } from "./types";

/*
 * What happened on a task, a line each, the newest first: who, what they did and when. An agent's work
 * is two lines, one where it began and one where it ended, and what it wrote on the task by beginning
 * and ending is in those. Plain data; ./task-activity.tsx draws it.
 */

/** Whom a line is about. `name` begins it, `inFull` is the tooltip where that says more. */
export interface LineAuthor {
  who: TaskAssignee;
  name: string;
  inFull?: string;
}

export type ActivityLine = { key: string; at: string } & (
  | { kind: "change"; by: LineAuthor; text: string }
  | { kind: "comment"; by: LineAuthor; comment: Comment }
  | { kind: "start"; by: LineAuthor; text: string; run: Run }
  /** `files`: how many it changed, where that isn't said above the description already. */
  | { kind: "end"; by: LineAuthor; text: string; files: number; run: Run }
  /** A question of its agent's that waits for an answer. Its card stands above the description. */
  | { kind: "asks"; by: LineAuthor; text: string }
  | { kind: "note"; note: KnowledgeNote }
);

// Who ---------------------------------------------------------------------------------------------

const sameAs = (a: TaskAssignee | null, b: TaskAssignee | null) => a?.type === b?.type && a?.id === b?.id;

/** A person or an agent inside a sentence: "you", "Riley", "Otterflo". */
const named = (ref: TaskAssignee, me: string): string => (ref.type === "agent" ? agentDisplayName(ref) : ref.id === me ? "you" : shortName(ref.name));

function personOf({ userId, name }: { userId: string; name: string }, me: string): LineAuthor {
  return { who: { type: "user", id: userId, name }, name: userId === me ? "You" : name };
}

function agentOf(agent: { id: string; name: string }, by: ActivityAuthor): LineAuthor {
  const name = agentDisplayName(agent);
  const lead = readLead(by.lead);
  return {
    who: { type: "agent", id: agent.id, name },
    name: agentWho(name, lead),
    inFull: lead ? startedByText(name, lead.name, by.name) : `${name} for ${by.name}`,
  };
}

/** Who made a change: a person, or an agent for one. */
const authorOf = (by: ActivityAuthor, me: string): LineAuthor => (by.agent ? agentOf(by.agent, by) : personOf(by, me));

// What a version changed --------------------------------------------------------------------------

const isStatus = (value: unknown): value is TaskStatus => typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
const isPriority = (value: unknown): value is TaskPriority => typeof value === "string" && (TASK_PRIORITIES as readonly string[]).includes(value);

function asRef(value: unknown): TaskAssignee | null {
  if (!value || typeof value !== "object") return null;
  const { type, id, name } = value as Partial<TaskAssignee>;
  return typeof name === "string" && typeof id === "string" ? { type: type === "agent" ? "agent" : "user", id, name } : null;
}

const labelList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

function assigneeText(from: TaskAssignee | null, to: TaskAssignee | null, by: TaskAssignee, me: string): string {
  if (!to) return "unassigned it";
  if (sameAs(to, by)) return from ? `took it from ${named(from, me)}` : "took it";
  return `${to.type === "agent" ? "assigned it" : "gave it"} to ${named(to, me)}`;
}

function reviewerText(from: TaskAssignee | null, to: TaskAssignee | null, by: TaskAssignee, me: string): string {
  if (to) return sameAs(to, by) ? "took on the review" : `asked ${named(to, me)} to review it`;
  if (!from) return "removed the reviewer";
  return sameAs(from, by) ? "left the review" : `took ${named(from, me)} off the review`;
}

function labelsText(from: string[], to: string[]): string {
  const added = to.filter((label) => !from.includes(label));
  const removed = from.filter((label) => !to.includes(label));
  if (added.length && removed.length) return "changed the labels";
  const [word, labels] = removed.length ? ["removed", removed] : ["added", added];
  return labels.length ? `${word} ${labels.length === 1 ? "the label" : "the labels"} ${labels.join(", ")}` : "changed the labels";
}

/** What one change says, or null for what nobody needs to read, such as a new place in its column. */
export function changeText({ field, from, to }: Change, by: TaskAssignee, me: string): string | null {
  switch (field) {
    case "status":
      return isStatus(to) ? `moved it to ${taskStatusLabels[to]}` : null;
    case "title":
      return typeof to === "string" ? `renamed it to “${to}”` : null;
    case "assignee":
      return assigneeText(asRef(from), asRef(to), by, me);
    case "reviewer":
      return reviewerText(asRef(from), asRef(to), by, me);
    case "priority":
      return !isPriority(to) ? null : to === "none" ? "removed the priority" : `set the priority to ${taskPriorityLabels[to]}`;
    case "labels":
      return labelsText(labelList(from), labelList(to));
    case "due":
      return typeof to === "string" ? `set the due date to ${formatDay(to)}` : "removed the due date";
    case "description":
      return "edited the description";
    case "design":
      return typeof to === "string" ? "linked a design" : "removed the design";
    case "id":
      return typeof to === "string" ? `gave it the ID ${to}` : null;
    default:
      return null;
  }
}

/** The order people care about. */
const FIELDS = ["status", "title", "assignee", "reviewer", "priority", "labels", "due", "description", "design", "id"];

/** "moved it to Done, removed the due date and edited the description". */
function sentence(parts: readonly string[]): string {
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** A version that mended the file: with what came back, where that is known. */
function fixText(changes: readonly Change[] | null | undefined, note: string | null): string {
  const status = changes?.find((change) => change.field === "status")?.to;
  const back = note ?? (isStatus(status) ? `status back to ${taskStatusLabels[status]}` : null);
  return back ? `fixed the file · ${back}` : "fixed the file";
}

/** What a version says, or null when nobody needs to read it. `first`: the one that made the task. */
export function versionText(item: ActivityItem, { me, first, fix }: { me: string; first: boolean; fix: { note: string | null } | null }): string | null {
  const by: TaskAssignee = item.by.agent ? { type: "agent", ...item.by.agent } : { type: "user", id: item.by.userId, name: item.by.name };
  if (fix || (item.fixed && by.type === "agent")) return fixText(item.changes, fix?.note ?? null);
  if (item.restoredFrom) return `went back to version ${item.restoredFrom}`;
  if (!item.changes) return "changed the task";
  if (item.changes.length === 0) return first ? "added it" : "edited the file";
  const parts = [...item.changes]
    .sort((a, b) => FIELDS.indexOf(a.field) - FIELDS.indexOf(b.field))
    .map((change) => changeText(change, by, me))
    .filter((text): text is string => text !== null);
  return parts.length ? sentence(parts) : null;
}

// What an agent wrote by beginning and ending -----------------------------------------------------

const MINUTE = 60_000;
const PLACE_FIELDS = new Set(["status", "assignee", "rank"]);
const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);
const near = (a: string | null | undefined, b: string | null | undefined, within: number) => Math.abs(time(a) - time(b)) < within;
const goesTo = (item: ActivityItem, field: string) => item.changes?.find((change) => change.field === field)?.to;

/** A version an agent saved that only moved the task: from one column to another, from one to another. */
function movedByAgent(item: ActivityItem): string | null {
  return item.type === "version" && item.by.agent && !item.restoredFrom && item.changes?.every(({ field }) => PLACE_FIELDS.has(field)) ? item.by.agent.id : null;
}

/** An agent's start puts the task in progress and in its own name. The line of its start says so already. */
export function isRunStart(item: ActivityItem, runs: readonly Run[]): boolean {
  const agent = movedByAgent(item);
  if (!agent) return false;
  const [status, assignee] = [goesTo(item, "status"), asRef(goesTo(item, "assignee"))];
  if ((status !== undefined && status !== "in_progress") || (assignee && assignee.id !== agent)) return false;
  return runs.some((run) => run.agent.id === agent && near(run.createdAt, item.at, MINUTE));
}

/** An agent's end gives the task back to its person, and puts it in review when it finished. */
export function isRunEnd(item: ActivityItem, run: Run): boolean {
  if (movedByAgent(item) !== run.agent.id || !item.changes?.length) return false;
  const [status, assignee] = [goesTo(item, "status"), asRef(goesTo(item, "assignee"))];
  if ((status !== undefined && status !== "in_review") || (assignee && assignee.id !== run.startedBy.userId)) return false;
  return near(run.finishedAt, item.at, 2 * MINUTE);
}

/** Who was to look at the task at a moment, from who does now and what changed since. Undefined where a version is too old to say. */
function reviewerAt(items: readonly ActivityItem[], now: TaskAssignee | null, at: string): TaskAssignee | null | undefined {
  let reviewer: TaskAssignee | null = now;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.type !== "version" || time(item.at) <= time(at)) continue;
    if (!item.changes) return undefined;
    const change = item.changes.find(({ field }) => field === "reviewer");
    if (change) reviewer = asRef(change.from);
  }
  return reviewer;
}

// The lines ---------------------------------------------------------------------------------------

/** What says nothing new the second time. */
const REPEATS = new Set(["edited the description", "edited the file", "changed the task"]);

/** Someone who goes on writing saves many versions: they are one line, at the time of the last, until an hour passes between two. */
function withoutRepeats(newestFirst: readonly ActivityLine[]): ActivityLine[] {
  return newestFirst.filter((line, index) => {
    const later = newestFirst[index - 1];
    if (line.kind !== "change" || later?.kind !== "change" || later.text !== line.text || !REPEATS.has(line.text)) return true;
    return !(sameAs(later.by.who, line.by.who) && near(later.at, line.at, 60 * MINUTE));
  });
}

export interface ActivityFacts {
  /** The task's activity as the API sends it, oldest first. */
  items: readonly ActivityItem[];
  /** What Otterflo remembered and the skills agents saved in this task's work. */
  notes?: readonly KnowledgeNote[];
  /** Who is reading. */
  me: string;
  /** Who looks at the task now. */
  reviewer: TaskAssignee | null;
  /** The run being followed, and its events. */
  live?: { runId: string; view: RunView } | null;
  /** The questions of that run's agent that wait for an answer (./run-facts.ts, `cardsOf`). */
  cards?: readonly Approval[];
  /** The run whose work stands above the description, its files with it. */
  above?: string | null;
  /** Whether this page mended the file with a version, and what came back. */
  fixOf?: (version: number | undefined) => { note: string | null } | null;
}

/** Everything that happened, the newest first. */
export function activityLines({ items, notes = [], me, reviewer, live = null, cards = [], above = null, fixOf = () => null }: ActivityFacts): ActivityLine[] {
  const runs = items.flatMap((item) => (item.type === "run" && item.run ? [item.run] : []));
  // Only the oldest version made the task. A later one can list no changes too: a slip that made a field unreadable, or its repair.
  const firstVersion = items.find((item) => item.type === "version");
  const lines: ActivityLine[] = [];

  items.forEach((item, index) => {
    if (item.type === "comment" && item.comment) {
      lines.push({ kind: "comment", key: `comment-${item.comment.id}`, at: item.at, by: authorOf(item.by, me), comment: item.comment });
    } else if (item.type === "version") {
      if (isRunStart(item, runs) || runs.some((run) => isRunEnd(item, run))) return;
      const text = versionText(item, { me, first: item === firstVersion, fix: fixOf(item.version) });
      if (text) lines.push({ kind: "change", key: `version-${item.version ?? index}-${index}`, at: item.at, by: authorOf(item.by, me), text });
    } else if (item.type === "run" && item.run) {
      lines.push(...runLines(item, item.run));
    }
  });
  for (const note of notes) lines.push({ kind: "note", key: note.key, at: note.at, note });

  function runLines(item: ActivityItem, run: Run): ActivityLine[] {
    const view = live?.runId === run.id ? live.view : null;
    const agent = agentOf(run.agent, item.by);
    const out: ActivityLine[] = [{ kind: "start", key: `start-${run.id}`, at: item.at, ...startOf(item, run, agent), run }];
    for (const card of view ? cards : []) {
      const whom = named({ type: "user", id: card.requestedFor.userId, name: card.requestedFor.name }, me);
      out.push({ kind: "asks", key: `asks-${card.id}`, at: card.createdAt || item.at, by: agent, text: card.hidden ? `asks ${whom} something you can't see` : `asks ${whom}: ${approvalLabel(card)}` });
    }
    const status = furthestStatus(view?.status, run.status);
    // A run that has just ended has its line once it is known when.
    if (isGoing(status) || !run.finishedAt) return out;
    const files = (view?.ended ? view.changedFiles : run.changedFiles).length;
    out.push({ kind: "end", key: `end-${run.id}`, at: run.finishedAt, ...endOf(status, run, view, agent), files: above === run.id ? 0 : files, run });
    return out;
  }

  function startOf(item: ActivityItem, run: Run, agent: LineAuthor): { by: LineAuthor; text: string } {
    const lead = readLead(item.by.lead);
    if (lead) {
      const name = agentDisplayName(lead);
      const { text } = leadStartLine(lead, agent.who.name, item.by.userId === me ? "you" : item.by.name);
      return { by: { who: { type: "agent", id: lead.id, name }, name, inFull: `${name} for ${item.by.name}` }, text };
    }
    const person = personOf(item.by, me);
    const by = run.routineId ? { ...person, name: person.name === "You" ? "Your routine" : `${item.by.name}'s routine` } : person;
    return { by, text: `gave it to ${agent.who.name}` };
  }

  function endOf(status: RunStatus, run: Run, view: RunView | null, agent: LineAuthor): { by: LineAuthor; text: string } {
    if (status === "stopped") {
      const [userId, name] = [view?.stoppedById, view?.stoppedBy];
      return userId && name ? { by: personOf({ userId, name }, me), text: `stopped ${agent.who.name}` } : { by: agent, text: "was stopped" };
    }
    if (status === "failed") return { by: agent, text: "stopped with an error" };
    const given = items.find((item) => isRunEnd(item, run));
    const asked = given && goesTo(given, "status") === "in_review" ? reviewerAt(items, reviewer, given.at) : null;
    return { by: agent, text: asked ? `finished and asked ${named(asked, me)} to review it` : "finished" };
  }

  // The newest first. What came at the same moment keeps its order: what was said later stands higher.
  const order = lines.map((line, index) => ({ line, index, at: time(line.at) || 0 }));
  order.sort((a, b) => b.at - a.at || b.index - a.index);
  return withoutRepeats(order.map(({ line }) => line)).filter(once());
}

/** The same thing twice in one list: the first stays. */
function once(): (line: ActivityLine) => boolean {
  const seen = new Set<string>();
  return ({ key }) => !seen.has(key) && Boolean(seen.add(key));
}

/** "3 files changed". */
export const filesChanged = (count: number): string => plural(count, "file changed", "files changed");

/** The name of whoever wrote a comment: no verb goes on after it. */
export const nameAlone = ({ name }: LineAuthor): string => name.replace(/,$/, "");
