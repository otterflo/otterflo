import { TASK_STATUSES, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { checkCron, defaultSchedule, describeSchedule, scheduleCron, scheduleDraft, shortSchedule, isTimeZone, type ScheduleDraft } from "./cron";
import { describePlugin, pluginDraft, pluginInput, pluginProblem, triggerFact, type PluginTriggerDraft } from "./plugin-triggers";
import type { EventKind, Trigger, TriggerInput } from "./types";

/*
 * The trigger editors' state (W49): a schedule, an event in the routine's folder, or a webhook.
 * A draft turns into what the API takes (contracts/routines.md, "Triggers") and back, and says
 * itself in words for the list, the routine's page and the editors' headers. Plain functions,
 * tested on their own.
 */

export const MAX_TRIGGERS = 5;
export const MAX_GLOB = 200;

export type EventSubject = "file" | "task";

export const FILE_EVENTS: ReadonlyArray<{ kind: EventKind; label: string }> = [
  { kind: "file.created", label: "created" },
  { kind: "file.updated", label: "changed" },
  { kind: "file.deleted", label: "deleted" },
];

export const TASK_EVENTS: ReadonlyArray<{ kind: EventKind; label: string }> = [
  { kind: "task.created", label: "created" },
  { kind: "task.status_changed", label: "moved" },
];

const isTaskEvent = (kind: EventKind) => kind.startsWith("task.");

export interface ScheduleTriggerDraft {
  key: string;
  id?: string;
  kind: "schedule";
  schedule: ScheduleDraft;
}

export interface EventTriggerDraft {
  key: string;
  id?: string;
  kind: "event";
  on: EventKind[];
  /** A glob relative to the folder; empty: anything in it. */
  path: string;
  /** For tasks moved: the statuses that count; empty: any. */
  statuses: string[];
}

export interface WebhookTriggerDraft {
  key: string;
  id?: string;
  kind: "webhook";
  /** Once saved. */
  url?: string;
}

export type TriggerDraft = ScheduleTriggerDraft | EventTriggerDraft | WebhookTriggerDraft | PluginTriggerDraft;

export type { PluginTriggerDraft };

let keys = 0;
const newKey = () => `t${++keys}`;

/** A new trigger of a kind, as the editor adds it. A plugin's comes from W152's picker (newPluginTrigger). */
export function newTrigger(kind: Exclude<TriggerDraft["kind"], "plugin">, timeZone?: string): TriggerDraft {
  switch (kind) {
    case "schedule":
      return { key: newKey(), kind, schedule: defaultSchedule(timeZone) };
    case "event":
      return { key: newKey(), kind, on: ["file.created", "file.updated"], path: "", statuses: [] };
    case "webhook":
      return { key: newKey(), kind };
  }
}

/** A saved trigger in the editor. */
export function triggerDraft(trigger: Trigger): TriggerDraft {
  switch (trigger.kind) {
    case "schedule":
      return { key: newKey(), id: trigger.id, kind: "schedule", schedule: scheduleDraft(trigger.cron, trigger.timeZone || "UTC") };
    case "event":
      return { key: newKey(), id: trigger.id, kind: "event", on: [...trigger.on], path: trigger.path ?? "", statuses: [...(trigger.status ?? [])] };
    case "webhook":
      return { key: newKey(), id: trigger.id, kind: "webhook", url: trigger.url };
    case "plugin":
      return pluginDraft(trigger);
  }
}

/** What the API takes for a trigger. A saved trigger keeps its id, so a webhook keeps its URL and secret. */
export function triggerInput(draft: TriggerDraft): TriggerInput {
  const id = draft.id ? { id: draft.id } : {};
  switch (draft.kind) {
    case "schedule":
      return { ...id, kind: "schedule", cron: scheduleCron(draft.schedule), timeZone: draft.schedule.timeZone };
    case "event": {
      const moved = draft.on.includes("task.status_changed");
      return {
        ...id,
        kind: "event",
        on: [...draft.on],
        path: draft.path.trim() || null,
        status: moved && draft.statuses.length ? [...draft.statuses] : null,
      };
    }
    case "webhook":
      return { ...id, kind: "webhook" };
    case "plugin":
      return pluginInput(draft);
  }
}

/** Files or tasks: what an event trigger listens to. Mixed lists read as files. */
export function eventSubject(draft: Pick<EventTriggerDraft, "on">): EventSubject {
  return draft.on.length > 0 && draft.on.every(isTaskEvent) ? "task" : "file";
}

/** Switching between files and tasks starts that side's usual changes, matching anything (a path means something else for each). */
export function withSubject(draft: EventTriggerDraft, subject: EventSubject): EventTriggerDraft {
  if (eventSubject(draft) === subject) return draft;
  return subject === "task"
    ? { ...draft, on: ["task.status_changed"], statuses: ["done"], path: "" }
    : { ...draft, on: ["file.created", "file.updated"], statuses: [], path: "" };
}

/** One change in or out, never leaving none. */
export function toggleEvent(draft: EventTriggerDraft, kind: EventKind): EventTriggerDraft {
  const on = draft.on.includes(kind) ? draft.on.filter((value) => value !== kind) : [...draft.on, kind];
  if (on.length === 0) return draft;
  const ordered = [...FILE_EVENTS, ...TASK_EVENTS].map((entry) => entry.kind).filter((value) => on.includes(value));
  return { ...draft, on: ordered, statuses: ordered.includes("task.status_changed") ? draft.statuses : [] };
}

/** Why a trigger can't be saved, or null. */
export function triggerProblem(draft: TriggerDraft): string | null {
  switch (draft.kind) {
    case "schedule": {
      if (draft.schedule.repeat !== "cron" && !/^\d{1,2}:\d{2}$/.test(draft.schedule.time.trim())) return "Pick a time.";
      if (!isTimeZone(draft.schedule.timeZone)) return "Pick a time zone.";
      const check = checkCron(scheduleCron(draft.schedule));
      return check.ok ? null : check.error;
    }
    case "event":
      if (draft.on.length === 0) return "Pick at least one change.";
      if (draft.path.trim().length > MAX_GLOB) return `A path is at most ${MAX_GLOB} characters.`;
      return null;
    case "webhook":
      return null;
    case "plugin":
      return pluginProblem(draft);
  }
}

/** Why the list of triggers can't be saved, or null: one to five, at most one webhook. */
export function triggersProblem(drafts: readonly TriggerDraft[]): string | null {
  if (drafts.length === 0) return "Add a trigger: a schedule, a change, a webhook or a plugin.";
  if (drafts.length > MAX_TRIGGERS) return `A routine has at most ${MAX_TRIGGERS} triggers.`;
  if (drafts.filter((draft) => draft.kind === "webhook").length > 1) return "A routine has one webhook at most.";
  return null;
}

// In words -----------------------------------------------------------------------------------

const STATUS_LABELS = taskStatusLabels as Record<string, string>;

/** "Done", "In review or Done". */
export function statusWords(statuses: readonly string[]): string {
  const labels = statuses.map((status) => STATUS_LABELS[status] ?? status);
  return labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
}

function eventVerbs(on: readonly EventKind[], statuses: readonly string[]): string {
  const verbs = on.map((kind) => {
    switch (kind) {
      case "file.created":
        return "added";
      case "file.updated":
        return "changed";
      case "file.deleted":
        return "deleted";
      case "task.created":
        return "created";
      case "task.status_changed":
        return statuses.length ? `moved to ${statusWords(statuses)}` : "moved";
    }
  });
  return verbs.length <= 1 ? verbs.join("") : `${verbs.slice(0, -1).join(", ")} or ${verbs.at(-1)}`;
}

/** An event trigger in words: "File added or changed", "Task moved to Done", with its path after a dot. */
export function describeEvent(trigger: { on: readonly EventKind[]; path?: string | null; status?: readonly string[] | null }): string {
  const tasks = trigger.on.filter(isTaskEvent);
  const files = trigger.on.filter((kind) => !isTaskEvent(kind));
  const parts: string[] = [];
  if (files.length) parts.push(`File ${eventVerbs(files, [])}`);
  if (tasks.length) parts.push(`${files.length ? "task" : "Task"} ${eventVerbs(tasks, trigger.status ?? [])}`);
  const words = parts.join(", ") || "Any change";
  return trigger.path ? `${words} · ${trigger.path}` : words;
}

/** A saved trigger in a few words, for the list and the routine's page. */
export function describeTrigger(trigger: Trigger, options: { short?: boolean } = {}): string {
  switch (trigger.kind) {
    case "schedule":
      return options.short ? shortSchedule(trigger.cron, trigger.timeZone) : describeSchedule(trigger.cron, trigger.timeZone);
    case "event":
      return describeEvent(trigger);
    case "webhook":
      return "Webhook";
    case "plugin":
      return options.short ? triggerFact(trigger) : describePlugin(trigger, trigger.account?.handle ?? null);
  }
}

/** A draft in words, for its editor's header. */
export function describeDraft(draft: TriggerDraft, folderName: string): string {
  switch (draft.kind) {
    case "schedule": {
      const cron = scheduleCron(draft.schedule);
      return checkCron(cron).ok ? describeSchedule(cron, draft.schedule.timeZone) : "Not a schedule yet";
    }
    case "event": {
      const subject = eventSubject(draft) === "task" ? "task" : "file";
      const where = draft.path.trim() ? `${draft.path.trim()}` : folderName;
      return `When a ${subject} in ${where} is ${eventVerbs(draft.on.filter((kind) => (subject === "task" ? isTaskEvent(kind) : !isTaskEvent(kind))), draft.statuses)}`;
    }
    case "webhook":
      return draft.url ? "Signed POST to its URL" : "Its URL and secret appear once you save";
    case "plugin":
      return describePlugin(draft, draft.account?.handle ?? null);
  }
}

/** The task statuses a "moved to" filter offers, in board order. */
export const STATUS_CHOICES: ReadonlyArray<{ status: string; label: string }> = (TASK_STATUSES as readonly string[]).map((status) => ({
  status,
  label: STATUS_LABELS[status] ?? status,
}));

export { scheduleDraft };
