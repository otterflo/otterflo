import type { Run } from "@/features/tasks/types";
import { workingText } from "@/features/chats/working-words";
import { describeSchedule } from "./cron";
import type { Firing, FiringKind, LastFiring, PausedReason, Routine, SkipReason, Trigger } from "./types";

/*
 * How routines read on screen (W48–W52): the list's groups and columns, a firing's line and
 * outcome, a run's result, why a routine is paused and what comes next. Plain functions over
 * the API's shapes, tested on their own; the components pick icons and colors by `tone`.
 */

/**
 * Gray, green, an agent at work (the halftone sea, indigo words), an agent's run waiting for the
 * person (the sea, amber words), red, or the warning yellow.
 */
export type Tone = "muted" | "success" | "agent" | "waiting" | "destructive" | "warning";

const ACTIVE_RUN = new Set(["queued", "running", "waiting_approval"]);

export const isRunActive = (status: string | null | undefined) => Boolean(status && ACTIVE_RUN.has(status));

/**
 * The run a routine's header shows as going: the active-runs list's, else the newest of its firings'
 * runs that is active, each read as the page last fetched it on its own. A run that ended there
 * (stopped, failed) never shows as running because the active-runs list hasn't caught up.
 */
export function goingRun(active: Run | null, recent: ReadonlyArray<Run | undefined>, byId: ReadonlyMap<string, Run>): Run | null {
  for (const run of [active, ...recent]) {
    if (!run) continue;
    const fresh = byId.get(run.id) ?? run;
    if (isRunActive(fresh.status)) return fresh;
  }
  return null;
}

// The list ----------------------------------------------------------------------------------

/** Active first, then paused, each by name. */
export function routineGroups(routines: readonly Routine[]): { active: Routine[]; paused: Routine[] } {
  const byName = (a: Routine, b: Routine) => a.name.localeCompare(b.name);
  return {
    active: routines.filter((routine) => routine.state === "active").sort(byName),
    paused: routines.filter((routine) => routine.state === "paused").sort(byName),
  };
}

export interface RoutineCounts {
  yours: number;
  paused: number;
  byTeam: ReadonlyMap<string, number>;
  runsToday: number;
}

/** The side panel's counts: the person's own, the paused ones, each team's (its projects' included). */
export function routineCounts(routines: readonly Routine[], userId: string): RoutineCounts {
  const byTeam = new Map<string, number>();
  for (const routine of routines) byTeam.set(routine.folder.teamId, (byTeam.get(routine.folder.teamId) ?? 0) + 1);
  return {
    yours: routines.filter((routine) => routine.owner.userId === userId).length,
    paused: routines.filter((routine) => routine.state === "paused").length,
    byTeam,
    runsToday: routines.reduce((sum, routine) => sum + routine.runsToday, 0),
  };
}

export type RoutineFilter = {
  triggers: ReadonlyArray<Trigger["kind"]>;
  action: "chat" | "task" | null;
  mine: boolean;
};

export const NO_FILTER: RoutineFilter = { triggers: [], action: null, mine: false };

export function filterRoutines(routines: readonly Routine[], filter: RoutineFilter, userId: string): Routine[] {
  return routines.filter(
    (routine) =>
      (filter.triggers.length === 0 || routine.triggers.some((trigger) => filter.triggers.includes(trigger.kind))) &&
      (filter.action === null || routine.action.kind === filter.action) &&
      (!filter.mine || routine.owner.userId === userId),
  );
}

export const filterCount = (filter: RoutineFilter) => filter.triggers.length + (filter.action ? 1 : 0) + (filter.mine ? 1 : 0);

// Times ---------------------------------------------------------------------------------------

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

function hm(date: Date): string {
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** "today 8:02", "Tue 8:00", "Nov 19": when something happened or will, in the reader's clock. */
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
    // Days ahead by name ("Tue 8:00"); days gone by their date ("Nov 19").
    const day = date.toLocaleDateString("en-US", { weekday: "short" });
    text = withTime ? `${day} ${hm(date)}` : day;
  } else {
    const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    text = day;
  }
  return options.capital ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** "Today 9:41", "Sun 22, 17:05", "Fri 20, 8:00", "Nov 2, 8:00": a row's time in the runs and firings lists. */
export function rowTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (sameDay(date, now)) return `Today ${hm(date)}`;
  if (now.getTime() - date.getTime() < 6 * 86_400_000) return `${date.toLocaleDateString("en-US", { weekday: "short" })} ${date.getDate()}, ${hm(date)}`;
  return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${hm(date)}`;
}

/** "8:06:41": a webhook delivery's time. */
export function clockSeconds(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}`;
}

/** The list's Next run: "Tue 8:00", "Today 16:00", "On change", "On delivery" or "Paused". */
export function nextRunLabel(routine: Pick<Routine, "state" | "nextRunAt" | "triggers">, now: Date = new Date()): string {
  if (routine.state === "paused") return "Paused";
  if (routine.nextRunAt) return whenLabel(routine.nextRunAt, now, { capital: true });
  if (routine.triggers.some((trigger) => trigger.kind === "event")) return "On change";
  if (routine.triggers.some((trigger) => trigger.kind === "webhook")) return "On delivery";
  return "Run now only";
}

/** "0:42", "2:04", "1:02:10": how long a run took or has taken. */
export function runClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** "2m 10s", "45s": a running run so far, for the list. */
export function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

/** How long a run took (or has taken), or null before it started. */
export function runDuration(run: Pick<Run, "startedAt" | "createdAt" | "finishedAt">, now: Date = new Date()): number | null {
  const start = Date.parse(run.startedAt ?? run.createdAt);
  if (Number.isNaN(start)) return null;
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now.getTime();
  return Number.isNaN(end) ? null : Math.max(0, end - start);
}

/** "1.2 KB", "310 KB", "640 bytes". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  return kb < 10 ? `${kb.toFixed(1).replace(/\.0$/, "")} KB` : `${Math.round(kb)} KB`;
}

// Firings -------------------------------------------------------------------------------------

export const SKIP_WORDS: Record<SkipReason, string> = {
  still_running: "still running",
  daily_limit: "daily limit",
  budget_spent: "budget spent",
  paused: "paused",
  missed: "missed while offline",
  lost_access: "lost access",
  suspended: "workspace suspended",
};

export interface Outcome {
  tone: Tone;
  label: string;
  /** What screen readers hear instead of a run's otter word: "Working". */
  spoken?: string;
}

/** A firing's outcome: "Started · running", "Skipped · still running", "Failed to start · runner busy". */
export function firingOutcome(firing: Pick<Firing, "status" | "reason" | "error" | "run">): Outcome {
  switch (firing.status) {
    case "starting":
      return { tone: "agent", label: "Starting" };
    case "started": {
      const status = firing.run?.status;
      if (status === "waiting_approval") return { tone: "waiting", label: "Started · waiting for you" };
      if (isRunActive(status)) return { tone: "agent", label: "Started · running" };
      if (status === "failed") return { tone: "destructive", label: "Started · failed" };
      if (status === "stopped") return { tone: "muted", label: "Started · stopped" };
      return { tone: "success", label: "Started" };
    }
    case "skipped":
      return { tone: firing.reason === "paused" || firing.reason === "budget_spent" ? "warning" : "muted", label: firing.reason ? `Skipped · ${SKIP_WORDS[firing.reason]}` : "Skipped" };
    case "failed_to_start":
      return { tone: "destructive", label: firing.error ? `Failed to start · ${firing.error}` : "Failed to start" };
  }
}

export type FiringTab = "all" | "started" | "skipped" | "failed";

export function firingTab(firing: Pick<Firing, "status" | "run">): Exclude<FiringTab, "all"> {
  if (firing.status === "skipped") return "skipped";
  if (firing.status === "failed_to_start" || firing.run?.status === "failed") return "failed";
  return "started";
}

export function firingTabCounts(firings: readonly Pick<Firing, "status" | "run">[]): Record<FiringTab, number> {
  const counts: Record<FiringTab, number> = { all: firings.length, started: 0, skipped: 0, failed: 0 };
  for (const firing of firings) counts[firingTab(firing)]++;
  return counts;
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
export const FIRING_KIND_WORDS: Record<FiringKind, string> = { schedule: "Schedule", event: "Change", webhook: "Webhook", manual: "Run now", plugin: "Plugin" };

/** The HTTP answer a webhook firing got: `429` when today's runs were used up, else `202`. */
export function deliveryStatus(firing: Pick<Firing, "status" | "reason">): 202 | 429 {
  return firing.status === "skipped" && firing.reason === "daily_limit" ? 429 : 202;
}

// Runs ----------------------------------------------------------------------------------------

/** A finished run's result, for the runs table: "Posted in chat", "In review", "Failed · <why>". A task run at work says its otter word. */
export function runResult(run: Pick<Run, "id" | "status" | "error" | "kind">): Outcome {
  switch (run.status) {
    case "queued":
      return { tone: "agent", label: "Queued" };
    case "running": {
      if (run.kind === "chat") return { tone: "agent", label: "Watch in chat" };
      const word = workingText(run.id);
      return { tone: "agent", label: word.text, spoken: word.spoken };
    }
    case "waiting_approval":
      return { tone: "waiting", label: "Waiting for you" };
    case "finished":
      return { tone: "success", label: run.kind === "chat" ? "Posted in chat" : "In review" };
    case "failed":
      return { tone: "destructive", label: run.error ? firstLine(run.error) : "Failed" };
    case "stopped":
      return { tone: "muted", label: "Stopped" };
  }
}

function firstLine(text: string): string {
  const line = text.split("\n")[0]!.trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/**
 * The list's Last run: from the last firing and, when the reader can see it, its run. "Done ·
 * today 8:02", "Running · 2m 10s", "Skipped · still running", "Failed · today 9:01".
 */
export function lastRunOutcome(last: LastFiring | null, run: Pick<Run, "status" | "startedAt" | "createdAt" | "finishedAt"> | null, now: Date = new Date()): Outcome & { running: boolean } {
  if (!last) return { tone: "muted", label: "Never ran", running: false };
  const when = whenLabel(last.at, now);
  if (last.status === "skipped") return { tone: "muted", label: last.reason ? `Skipped · ${SKIP_WORDS[last.reason]}` : "Skipped", running: false };
  if (last.status === "failed_to_start") return { tone: "destructive", label: `Failed · ${when}`, running: false };
  if (last.status === "starting") return { tone: "agent", label: "Starting", running: true };
  if (run && isRunActive(run.status)) {
    const took = runDuration(run, now);
    if (run.status === "waiting_approval") return { tone: "waiting", label: "Waiting for you", running: true };
    return { tone: "agent", label: `Running${took !== null ? ` · ${elapsed(took)}` : ""}`, running: true };
  }
  if (run?.status === "failed") return { tone: "destructive", label: `Failed · ${when}`, running: false };
  if (run?.status === "stopped") return { tone: "muted", label: `Stopped · ${when}`, running: false };
  if (run?.status === "finished") return { tone: "success", label: `Done · ${when}`, running: false };
  return { tone: "success", label: `Started · ${when}`, running: false };
}

/** Runs today against the daily limit, warning once nine in ten are used. */
export function runsTodayTone(runsToday: number, max: number): "normal" | "warning" | "full" {
  if (runsToday >= max) return "full";
  return runsToday / Math.max(1, max) >= 0.9 ? "warning" : "normal";
}

// Paused --------------------------------------------------------------------------------------

export interface PausedText {
  /** The banner's lead: "Paused after 3 failed runs in a row". */
  title: string;
  /** The list's chip: "3 failed runs in a row", "Charlie Grant left Acme". */
  chip: string;
}

/** Why a routine is paused, in its banner and the list's chip. */
export function pausedText(
  routine: Pick<Routine, "pausedReason" | "pausedBy" | "owner" | "folder">,
  viewer: { userId: string },
  workspaceName: string,
): PausedText {
  const by = routine.pausedBy ? (routine.pausedBy.userId === viewer.userId ? "you" : routine.pausedBy.name) : null;
  const reason: PausedReason = routine.pausedReason ?? "manual";
  switch (reason) {
    case "failures":
      return { title: "Paused after 3 failed runs in a row", chip: "3 failed runs in a row" };
    case "owner_left":
      return { title: "Paused because its owner left", chip: `${routine.owner.name} left ${workspaceName}` };
    case "lost_access":
      return {
        title: `Paused: ${routine.owner.userId === viewer.userId ? "you" : routine.owner.name} can no longer open ${routine.folder.path}`,
        chip: "Lost access",
      };
    case "taken_over":
      return {
        title: by ? `Paused after ${by === "you" ? "you" : by} took it over` : "Paused after a take-over",
        chip: "Taken over",
      };
    case "plugin_disconnected":
      return { title: "Paused because a plugin it uses was disconnected", chip: "Plugin disconnected" };
    case "combined":
      return { title: "Paused: combined into a routine with lanes", chip: "Combined" };
    case "manual":
      return { title: by ? `Paused by ${by}` : "Paused", chip: by ? `Paused by ${by === "you" ? "you" : by.split(/\s+/)[0]}` : "Paused" };
  }
}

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

