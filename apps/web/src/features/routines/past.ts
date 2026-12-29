import { clockTime, runTime } from "@/lib/time";
import { formatCents } from "@/features/spend/money";
import { describeSchedule } from "./cron";
import { firingLine, isRunActive, skippedWords, waitingFor } from "./display";
import type { StartsTab } from "./paths";
import { eventLine, problemWords } from "./plugin-triggers";
import { lanesWords, resultWords, type Tone } from "./results";
import type { Firing, PersonRef, Routine, Wrote } from "./types";

/*
 * A routine's starts as its page tells them: which of them it lists, what came of each in a few words, and
 * whose result it shows. Plain functions over the API's shapes, tested on their own.
 */

/** When it ended, or when it came where nothing ran. */
export const endOf = (firing: Firing): string => firing.run?.finishedAt ?? firing.receivedAt;

/** Something of it still goes on: its run, or a lane's. */
export function isGoing({ status, run, results }: Firing): boolean {
  return status === "starting" || (status === "started" && (isRunActive(run?.status) || Boolean(results?.some(({ state }) => state === "queued" || state === "running"))));
}

/** It waits for its chat, and then starts by itself. */
export const waitsForChat = ({ status, retryUntil }: Pick<Firing, "status" | "retryUntil">, now: Date): boolean => status === "skipped" && Boolean(retryUntil) && Date.parse(retryUntil!) > now.getTime();

const RECENT = 3;

/** The newest few that are over. What was skipped while it was paused is no news. */
export function recentStarts(firings: readonly Firing[], now: Date): Firing[] {
  return firings.filter((firing) => !isGoing(firing) && !waitsForChat(firing, now) && !(firing.status === "skipped" && firing.reason === "paused")).slice(0, RECENT);
}

/** One of them failed: it couldn't start, its run failed, or a lane's did. */
const hasFailed = ({ status, run, results }: Firing): boolean =>
  status === "failed_to_start" || run?.status === "failed" || Boolean(results?.some((result) => result.state === "failed" && result.run?.status !== "stopped"));

export function tabOf(firing: Firing): Exclude<StartsTab, "all"> {
  if (firing.status === "skipped") return "skipped";
  return hasFailed(firing) ? "failed" : "started";
}

/**
 * Whose result the page shows: the newest run that went well. `trouble`: a newer one that didn't, or that
 * couldn't even start.
 */
export function newestResult(firings: readonly Firing[]): { shown: Firing | null; trouble: Firing | null } {
  const over = firings.filter((firing) => firing.status === "failed_to_start" || (firing.run && !isGoing(firing)));
  const shown = over.find(({ run }) => run?.status === "finished") ?? null;
  return { shown, trouble: over[0] && over[0] !== shown ? over[0] : null };
}

/** What the server just said over what was known already, the newest first. */
export function mergeFirings(known: readonly Firing[], fresh: readonly Firing[]): Firing[] {
  const byId = new Map([...known, ...fresh].map((firing) => [firing.id, firing]));
  return [...byId.values()].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
}

/** "December 21", "Dec 21, 2025": a run's day is always a date, so that a list of them reads like a calendar. `month`: "Dec 21", without room for more. */
export function dateWords(iso: string, now: Date, month: "long" | "short" = "long"): string {
  const date = new Date(iso);
  return date.toLocaleDateString("en-US", date.getFullYear() === now.getFullYear() ? { month, day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** "Today's run", "The run on December 21", and with its time where that day has more. One that nothing came of is a start. */
export function runLabel(firing: Firing, firings: readonly Firing[], now: Date): string {
  const at = endOf(firing);
  const day = dateWords(at, now);
  const isToday = day === dateWords(now.toISOString(), now);
  const what = firing.run || firing.results?.length ? "run" : "start";
  const hasMore = firings.some((other) => other.id !== firing.id && dateWords(endOf(other), now) === day);
  if (isToday && !hasMore) return `Today's ${what}`;
  return [`The ${what}`, !isToday && `on ${day}`, hasMore && `at ${clockTime(at)}`].filter(Boolean).join(" ");
}

// What came of it ---------------------------------------------------------------------------

export interface StartWords {
  text: string;
  /** What in it matters most. */
  tone: Tone;
  /** What it is made of, with a comma between them, where that isn't of one tone. */
  parts?: ReadonlyArray<{ text: string; tone: Tone }>;
}

const quiet = (text: string): StartWords => ({ text, tone: "quiet" });
const failed = (text: string): StartWords => ({ text, tone: "failed" });

function inParts(parts: ReadonlyArray<{ text: string; tone: Tone }>): StartWords {
  const tone = (["failed", "waiting"] as const).find((loud) => parts.some((part) => part.tone === loud)) ?? "quiet";
  const text = parts.map((part) => part.text).join(", ");
  return parts.every((part) => part.tone === tone) ? { text, tone } : { text, tone, parts };
}

export function startWords(firing: Firing, owner: PersonRef, readerId: string, now: Date): StartWords {
  const { status, run, results, wrote } = firing;
  if (status === "starting") return quiet("Starting");
  if (status === "skipped") return quiet(waitsForChat(firing, now) ? `Waits for its chat, until ${clockTime(firing.retryUntil)}` : skippedWords(firing));
  if (status === "failed_to_start") return failed(`Couldn't start: ${problemWords(firing) ?? firing.error ?? "something went wrong"}`);
  if (!run) return results?.length ? inParts(lanesWords(results, { owner, keeper: null }, readerId, now)) : quiet("Started");

  const task = run.taskId ? `${run.taskId} · ` : "";
  switch (run.status) {
    case "queued":
      return quiet(`${task}Waits for its turn`);
    case "waiting_approval": {
      const { isYours, label } = waitingFor(owner, readerId);
      return { text: `${task}${label}`, tone: isYours ? "waiting" : "quiet" };
    }
    case "waiting_helpers":
      return quiet(`${task}Waiting for its subagents`);
    case "running":
      return quiet(`${task}Working`);
    case "failed":
      return failed(`${task}${run.error ? `Failed: ${firstLine(run.error)}` : "Failed"}`);
    case "stopped":
      return quiet(`${task}Stopped`);
    default: {
      // That it waits to be checked, by the person reading or for too long, says more than what it wrote.
      const check = results?.length === 1 ? resultWords(results[0]!, { owner, keeper: null }, readerId, now) : null;
      if (check && check.tone !== "quiet") return { text: `${task}${check.text}`, tone: check.tone };
      return quiet(`${task}${wrote?.line ?? didWords(wrote) ?? (wrote && run.canRead !== false ? "Finished without writing anything" : "Finished")}`);
    }
  }
}

/** What it did, when it said nothing. */
export function didWords(wrote: Wrote | null | undefined): string | null {
  const sent = wrote?.sent.at(-1);
  if (sent) return `${sent.summary}${wrote!.sent.length > 1 ? ` and ${wrote!.sent.length - 1} more` : ""}`;
  return wrote?.files ? `Changed ${wrote.files} ${wrote.files === 1 ? "file" : "files"}` : null;
}

export function firstLine(text: string): string {
  const line = text.trim().split("\n")[0]!.trim();
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

// What started it, how long it took, what it cost ---------------------------------------------

export function startedBy(firing: Firing, routine: Pick<Routine, "triggers" | "folder">, readerId: string): string {
  const { trigger, by, plugin } = firing;
  if (trigger.kind === "manual" && by) return `Run now by ${by.userId === readerId ? "you" : by.name}`;
  const [event] = plugin?.events ?? [];
  if (event) {
    const { text, subject } = eventLine(event);
    const more = plugin!.total - 1;
    return `${text}${subject ? `, “${subject}”` : ""}${more > 0 ? ` and ${more} more` : ""}`;
  }
  if (trigger.kind === "schedule") {
    const schedules = routine.triggers.filter((each) => each.kind === "schedule");
    const which = schedules.length > 1 ? schedules.find(({ id }) => id === trigger.id) : null;
    return which ? describeSchedule(which.cron, which.timeZone) : "On schedule";
  }
  return firingLine(firing, routine);
}

/** "3m 02s", "$0.15": the numbers of one start, of what is known. */
export function startNumbers({ run }: Pick<Firing, "run">): string[] {
  const took = run?.startedAt && run.finishedAt ? runTime(run.startedAt, Date.parse(run.finishedAt)) : null;
  const cost = run && !isRunActive(run.status) && typeof run.costCents === "number" ? formatCents(run.costCents) : null;
  return [took, cost].filter((fact) => fact !== null);
}
