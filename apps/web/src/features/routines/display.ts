import type { RunningRow } from "@/features/runs/running";
import { clock, describeSchedule } from "./cron";
import type { Firing, FiringKind, PausedReason, PersonRef, Routine, SkipReason } from "./types";

/*
 * How routines read on screen: the lists' groups, how a routine stands, a time, what started a run and
 * why a routine is paused. Plain functions over the API's shapes, tested on their own.
 */

/** `waiting_helpers`: its turn ended while the agents it started work. */
const ACTIVE_RUN = new Set(["queued", "running", "waiting_approval", "waiting_helpers"]);

export const isRunActive = (status: string | null | undefined) => Boolean(status && ACTIVE_RUN.has(status));

// The list ----------------------------------------------------------------------------------

/** The ones that are on, then the paused ones, each by name: a row stays where it was when something runs. */
export function routineGroups(routines: readonly Routine[]): { active: Routine[]; paused: Routine[] } {
  const byName = (a: Routine, b: Routine) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  return {
    active: routines.filter((routine) => routine.state === "active").sort(byName),
    paused: routines.filter((routine) => routine.state === "paused").sort(byName),
  };
}

/** How many each team folder has, its projects' and the paused ones included. */
export function routinesByTeam(routines: readonly Routine[]): ReadonlyMap<string, number> {
  const byTeam = new Map<string, number>();
  for (const { folder } of routines) byTeam.set(folder.teamId, (byTeam.get(folder.teamId) ?? 0) + 1);
  return byTeam;
}

/** How a routine stands: its newest run, or that it couldn't start. Skipped starts don't count. */
export type Standing =
  | { kind: "never" }
  /** `since`: when that run started. */
  | { kind: "working" | "waiting"; since: string | null }
  | { kind: "done" | "failed" | "stopped"; at: string };

/** `run` is what goes now, as the app's list of running work has it: read more often than the routines, and the first to know. */
export function standing({ lastRun, lastFiring }: Pick<Routine, "lastRun" | "lastFiring">, run?: Pick<RunningRow, "id" | "status" | "startedAt"> | null): Standing {
  // The routine can know first, too: the same run ended.
  const going = run && !(lastRun?.finishedAt && lastRun.run?.id === run.id) ? run : null;
  const status = going?.status ?? lastRun?.status;
  const since = (going?.startedAt || null) ?? lastRun?.run?.startedAt ?? lastRun?.at ?? null;
  if (status === "waiting_approval") return { kind: "waiting", since };
  if (isRunActive(status) || lastFiring?.status === "starting") return { kind: "working", since };
  if (lastFiring?.status === "failed_to_start") return { kind: "failed", at: lastFiring.at };
  if (!lastRun) {
    // An older server says only that it started.
    return lastRun === undefined && lastFiring?.status === "started" ? { kind: "done", at: lastFiring.at } : { kind: "never" };
  }
  return { kind: status === "failed" ? "failed" : status === "stopped" ? "stopped" : "done", at: lastRun.finishedAt ?? lastRun.at };
}

// Times ---------------------------------------------------------------------------------------

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

const hm = (date: Date) => clock(date.getHours(), date.getMinutes());

/** "today 8:02 AM", "Tue 8:00 AM", "Nov 19": when something happened or will, in the reader's clock. */
export function whenLabel(iso: string | null | undefined, now: Date = new Date(), options: { capital?: boolean; time?: boolean } = {}): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const withTime = options.time ?? true;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  let text: string;
  if (sameDay(date, now)) text = withTime ? `today ${hm(date)}` : "today";
  else if (sameDay(date, tomorrow)) text = withTime ? `tomorrow ${hm(date)}` : "tomorrow";
  else if (sameDay(date, yesterday)) text = withTime ? `yesterday ${hm(date)}` : "yesterday";
  else if (date.getTime() > now.getTime() && date.getTime() - now.getTime() < 6 * 86_400_000) {
    // Days ahead by name ("Tue 8:00 AM"); days gone by their date ("Nov 19").
    const day = date.toLocaleDateString("en-US", { weekday: "short" });
    text = withTime ? `${day} ${hm(date)}` : day;
  } else {
    const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    text = day;
  }
  return options.capital ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** "Today 9:41 AM", "Sun 22, 5:05 PM", "Nov 2, 8:00 AM": a row's time in the Inbox. */
export function rowTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (sameDay(date, now)) return `Today ${hm(date)}`;
  if (now.getTime() - date.getTime() < 6 * 86_400_000) return `${date.toLocaleDateString("en-US", { weekday: "short" })} ${date.getDate()}, ${hm(date)}`;
  return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${hm(date)}`;
}

/** "8:06:41 AM": a webhook delivery's time. */
export function clockSeconds(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return hm(date).replace(" ", `:${String(date.getSeconds()).padStart(2, "0")} `);
}

/** "1.2 KB", "310 KB", "640 bytes". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  return kb < 10 ? `${kb.toFixed(1).replace(/\.0$/, "")} KB` : `${Math.round(kb)} KB`;
}

// Starts --------------------------------------------------------------------------------------

/** Somebody inside a sentence: "you", "Sam". */
export const called = (person: PersonRef, readerId: string): string => (person.userId === readerId ? "you" : person.name === "Former member" ? "a former member" : firstOf(person.name));

/** Who something waits for: a run for the routine's owner, who alone can answer it, a result for whoever checks it. For anyone else it isn't theirs to do. */
export const waitingFor = (person: PersonRef, readerId: string): { isYours: boolean; label: string } => ({ isYours: person.userId === readerId, label: `Waiting for ${called(person, readerId)}` });

const SKIPPED: Record<SkipReason, string> = {
  still_running: "its last run was still going",
  daily_limit: "that day's runs were used up",
  budget_spent: "its budget was spent",
  paused: "it was paused",
  missed: "Otterflo was offline",
  lost_access: "its owner couldn't open the folder",
  suspended: "the workspace was suspended",
};

/** Why a start, or one of its lanes, came to nothing. */
export function skippedWords({ reason, error }: { reason: SkipReason | null; error: string | null }): string {
  if (reason === "still_running" && error === "Its chat was busy") return "Skipped, its chat was busy";
  // The server knows better which of several it is.
  if (reason === "lost_access" && error) return `Skipped. ${error}`;
  return reason && SKIPPED[reason] ? `Skipped, ${SKIPPED[reason]}` : "Skipped";
}

const CHANGE_WORDS: Record<string, string> = {
  "file.created": "created",
  "file.updated": "changed",
  "file.deleted": "deleted",
  "task.created": "created",
  "task.status_changed": "moved",
};

/** A path inside the routine's folder: "/Development/incidents/INC-311.md" → "incidents/INC-311.md". */
export function folderRelative(path: string, folderPath: string): string {
  const folder = folderPath.replace(/\/+$/, "");
  return path.toLowerCase().startsWith(`${folder.toLowerCase()}/`) ? path.slice(folder.length + 1) : path.replace(/^\/+/, "");
}

/**
 * What fired a firing, as its row says it: the schedule in words, the one change ("incidents/
 * INC-311.md changed", "DEV-219 Faster CSV export moved to Done"), or the API's summary.
 */
export function firingLine(firing: Pick<Firing, "trigger" | "summary" | "changes" | "total" | "by">, routine: Pick<Routine, "triggers" | "folder">): string {
  if (firing.trigger.kind === "schedule") {
    const trigger = routine.triggers.find((item) => item.id === firing.trigger.id);
    return trigger?.kind === "schedule" ? describeSchedule(trigger.cron, trigger.timeZone) : firing.summary;
  }
  if (firing.trigger.kind === "event" && firing.changes?.length === 1 && (firing.total ?? 1) === 1) {
    const change = firing.changes[0]!;
    const verb = change.kind === "task.status_changed" && change.to ? `moved to ${statusLabel(change.to)}` : CHANGE_WORDS[change.kind] ?? "changed";
    const what = change.taskId ? `${change.taskId}${change.title ? ` ${change.title}` : ""}` : folderRelative(change.path, routine.folder.path);
    return `${what} ${verb}`;
  }
  if (firing.trigger.kind === "manual") return firing.by ? `Run now by ${firing.by.name}` : firing.summary || "Run now";
  return firing.summary;
}

const STATUS_NAMES: Record<string, string> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  canceled: "Canceled",
};

const statusLabel = (status: string) => STATUS_NAMES[status] ?? status;

/** A firing's kind as a word, for icons' labels. */
export const FIRING_KIND_WORDS: Record<FiringKind, string> = { schedule: "Schedule", event: "Change", webhook: "Webhook", manual: "Run now", github: "GitHub", plugin: "Plugin" };

/** The HTTP answer a webhook firing got: `429` when today's runs were used up, else `202`. */
export function deliveryStatus(firing: Pick<Firing, "status" | "reason">): 202 | 429 {
  return firing.status === "skipped" && firing.reason === "daily_limit" ? 429 : 202;
}

// Paused --------------------------------------------------------------------------------------

export interface PausedText {
  /** On its page: "Paused after 3 failed runs in a row". */
  title: string;
  /** In a list: "Paused after 3 failures", "Its owner left". */
  short: string;
}

/** Why a routine is paused. */
export function pausedText(routine: Pick<Routine, "pausedReason" | "pausedBy" | "owner" | "folder">, viewer: { userId: string }): PausedText {
  const by = routine.pausedBy ? (routine.pausedBy.userId === viewer.userId ? "you" : routine.pausedBy.name) : null;
  const reason: PausedReason = routine.pausedReason ?? "manual";
  switch (reason) {
    case "failures":
      return { title: "Paused after 3 failed runs in a row", short: "Paused after 3 failures" };
    case "owner_left":
      return { title: "Paused because its owner left", short: "Its owner left" };
    case "lost_access":
      return {
        title: `Paused: ${routine.owner.userId === viewer.userId ? "you" : routine.owner.name} can no longer open ${routine.folder.path}`,
        short: "Lost access",
      };
    case "taken_over":
      return { title: by ? `Paused after ${by} took it over` : "Paused after a take-over", short: by ? `Taken over by ${firstOf(by)}` : "Taken over" };
    case "plugin_disconnected":
      return { title: "Paused because a plugin it uses was disconnected", short: "An account was disconnected" };
    case "combined":
      return { title: "Paused: combined into a routine with lanes", short: "Combined" };
    case "manual":
      return { title: by ? `Paused by ${by}` : "Paused", short: by ? `Paused by ${firstOf(by)}` : "Paused" };
  }
}

const firstOf = (name: string) => name.trim().split(/\s+/)[0]!;

/**
 * Whether resume can bring it back: one whose owner left comes back only through a take-over
 * (the API answers `409`).
 */
export function canResume(routine: Pick<Routine, "state" | "pausedReason" | "canManage">): boolean {
  return routine.canManage && routine.state === "paused" && routine.pausedReason !== "owner_left";
}

/** Owners and admins may take over someone else's routine. */
export function canTakeOver(routine: Pick<Routine, "owner">, viewer: { userId: string; role: string }): boolean {
  return (viewer.role === "owner" || viewer.role === "admin") && routine.owner.userId !== viewer.userId;
}

