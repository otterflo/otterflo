import { TASK_STATUSES, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { checkCron, defaultSchedule, describeSchedule, scheduleCron, scheduleDraft, shortSchedule, isTimeZone, type ScheduleDraft } from "./cron";
import { describePlugin, pluginDraft, pluginInput, pluginProblem, triggerFact, type PluginTriggerDraft } from "./plugin-triggers";
import { GITHUB_EVENTS, type EventKind, type GithubEvent, type Trigger, type TriggerInput } from "./types";

/*
 * The trigger editors' state: a schedule, a change in the routine's folder, a webhook, what happens
 * to its tasks' pull requests, or something in a plugin account.
 * A draft turns into what the API takes (contracts/routines.md, "Triggers") and back, and says
 * itself in words for the list, the routine's page and the editors' headers. Plain functions,
 * tested on their own.
 */

export const MAX_TRIGGERS = 5;
export const MAX_GLOB = 200;

export type EventSubject = "file" | "task";

export const FILE_EVENTS: ReadonlyArray<{ kind: EventKind; label: string }> = [
  { kind: "file.created", label: "added" },
  { kind: "file.updated", label: "changed" },
  { kind: "file.deleted", label: "deleted" },
];

export const TASK_EVENTS: ReadonlyArray<{ kind: EventKind; label: string }> = [
  { kind: "task.created", label: "created" },
  { kind: "task.status_changed", label: "moved" },
];

export const GITHUB_CHOICES: ReadonlyArray<{ event: GithubEvent; label: string }> = [
  { event: "pull_request.comment", label: "Someone comments on a pull request" },
  { event: "check.failed", label: "A check fails" },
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

export interface GithubTriggerDraft {
  key: string;
  id?: string;
  kind: "github";
  on: GithubEvent[];
}

export type TriggerDraft = ScheduleTriggerDraft | EventTriggerDraft | WebhookTriggerDraft | GithubTriggerDraft | PluginTriggerDraft;

export type { PluginTriggerDraft };

let keys = 0;
const newKey = () => `t${++keys}`;

/** A new trigger of a kind, as the editor adds it. A plugin's comes from its own picker (newPluginTrigger). */
export function newTrigger(kind: Exclude<TriggerDraft["kind"], "plugin">, timeZone?: string): TriggerDraft {
  switch (kind) {
    case "schedule":
      return { key: newKey(), kind, schedule: defaultSchedule(timeZone) };
    case "event":
      return { key: newKey(), kind, on: ["file.created", "file.updated"], path: "", statuses: [] };
    case "webhook":
      return { key: newKey(), kind };
    case "github":
      return { key: newKey(), kind, on: [...GITHUB_EVENTS] };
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
    case "github":
      return { key: newKey(), id: trigger.id, kind: "github", on: [...trigger.on] };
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
    case "github":
      return { ...id, kind: "github", on: [...draft.on] };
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

/** One thing that happens on GitHub in or out, never leaving none, in the order the editor lists them. */
export function toggleGithub(draft: GithubTriggerDraft, event: GithubEvent): GithubTriggerDraft {
  const on = GITHUB_EVENTS.filter((each) => (each === event ? !draft.on.includes(each) : draft.on.includes(each)));
  return on.length ? { ...draft, on } : draft;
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
    case "github":
      return draft.on.length ? null : "Pick a comment, a failed check or both.";
    case "plugin":
      return pluginProblem(draft);
  }
}

/** Why the list of triggers can't be saved, or null: one to five, at most one webhook and one for GitHub. */
export function triggersProblem(drafts: readonly TriggerDraft[]): string | null {
  if (drafts.length === 0) return "Add a trigger: a schedule, a change, a webhook or a plugin.";
  if (drafts.length > MAX_TRIGGERS) return `A routine has at most ${MAX_TRIGGERS} triggers.`;
  if (drafts.filter((draft) => draft.kind === "webhook").length > 1) return "A routine has one webhook at most.";
  if (drafts.filter((draft) => draft.kind === "github").length > 1) return "A routine has one GitHub trigger at most.";
  return null;
}

// In words -----------------------------------------------------------------------------------

const STATUS_LABELS = taskStatusLabels as Record<string, string>;

/** "Done", "In review or Done". */
export const statusWords = (statuses: readonly string[]): string => orWords(statuses.map((status) => STATUS_LABELS[status] ?? status));

const orWords = (words: readonly string[]) => (words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);

/** "added or changed", "moved to Done": what is done to a file or a task. */
export function eventVerbs(on: readonly EventKind[], statuses: readonly string[]): string {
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
  return orWords(verbs);
}

/** "a file changes", "a file is added or changed", "a task moves to Done". */
function eventPhrase(thing: string, on: readonly EventKind[], statuses: readonly string[]): string {
  if (on.length === 1 && on[0] === "file.updated") return `${thing} changes`;
  if (on.length === 1 && on[0] === "task.status_changed") return `${thing} moves${statuses.length ? ` to ${statusWords(statuses)}` : ""}`;
  return `${thing} is ${eventVerbs(on, statuses)}`;
}

/** An event trigger in words: "When a file is added or changed", "When a task moves to Done". Its path comes after a dot, unless it is left out. */
export function describeEvent(trigger: { on: readonly EventKind[]; path?: string | null; status?: readonly string[] | null }): string {
  const tasks = trigger.on.filter(isTaskEvent);
  const files = trigger.on.filter((kind) => !isTaskEvent(kind));
  const parts = [
    ...(files.length ? [eventPhrase("a file", files, [])] : []),
    ...(tasks.length ? [eventPhrase("a task", tasks, trigger.status ?? [])] : []),
  ];
  const words = `When ${parts.join(" or ") || "something changes"}`;
  return trigger.path ? `${words} · ${trigger.path}` : words;
}

const GITHUB_WORDS: Record<GithubEvent, string> = {
  "pull_request.comment": "a pull request gets a comment",
  "check.failed": "a check fails",
};

/** "When a check fails", "When a pull request gets a comment or a check fails". */
export function describeGithub({ on }: { on: readonly GithubEvent[] }): string {
  const words = on.map((event) => GITHUB_WORDS[event]).filter(Boolean);
  return words.length ? `When ${words.join(" or ")}` : "When something happens on GitHub";
}

/** What starts a routine, in words: "Mondays, 8:38 AM Eastern", "When a file changes". `short` is for a list: the time zone only when it isn't the reader's, no path, and nothing about which emails. */
export function describeTrigger(trigger: Trigger, options: { short?: boolean } = {}): string {
  switch (trigger.kind) {
    case "schedule":
      return options.short ? shortSchedule(trigger.cron, trigger.timeZone) : describeSchedule(trigger.cron, trigger.timeZone);
    case "event":
      return describeEvent(options.short ? { ...trigger, path: null } : trigger);
    case "webhook":
      return "When a webhook calls";
    case "github":
      return describeGithub(trigger);
    case "plugin":
      return options.short ? triggerFact(trigger) : describePlugin(trigger, trigger.account?.handle ?? null);
  }
}

/** A draft in words, for its editor's header. Nothing where the header says it all. */
export function describeDraft(draft: TriggerDraft, folderName: string): string {
  switch (draft.kind) {
    case "schedule": {
      const cron = scheduleCron(draft.schedule);
      return checkCron(cron).ok ? describeSchedule(cron, draft.schedule.timeZone) : "Not a schedule yet";
    }
    case "event": {
      const path = draft.path.trim();
      const words = describeEvent({ on: draft.on, path, status: draft.statuses });
      return path ? words : `${words} in ${folderName}`;
    }
    case "webhook":
      return "";
    case "github":
      return describeGithub(draft);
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
