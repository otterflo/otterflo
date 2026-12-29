import { nextUtcMidnight } from "./api";
import { clock, localTimeZone, nextTimes, zonedParts } from "./cron";
import type { Routine } from "./types";

/*
 * What comes next, in the reader's own day. Never a time that isn't true: nothing for a routine that is
 * paused or that nothing plans, and once today's runs are used up the first start after they begin again.
 */

type Planned = Pick<Routine, "state" | "nextRunAt" | "triggers" | "limits" | "runsToday">;

/** How long after its time a start may still be on its way: the server looks every few seconds. */
const ON_ITS_WAY = 2 * 60_000;

/** Today's runs are used up. Days are counted in UTC, as the server does. */
export const noRunsLeft = ({ runsToday, limits }: Pick<Routine, "runsToday" | "limits">): boolean => runsToday >= limits.maxRunsPerDay;

/** The next start that will run. */
export function nextStart(routine: Planned, now: Date): Date | null {
  if (routine.state === "paused" || !routine.nextRunAt) return null;
  const said = new Date(routine.nextRunAt);
  const from = noRunsLeft(routine) ? nextUtcMidnight(now) : new Date(now.getTime() - ON_ITS_WAY);
  if (said >= from) return said;
  // What the server said is over, or is skipped: the first of its schedules after that.
  const after = new Date(Math.max(from.getTime(), now.getTime()) - 1);
  const times = routine.triggers.flatMap((trigger) => (trigger.kind === "schedule" ? nextTimes(trigger.cron, trigger.timeZone, after, 1) : []));
  return times.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
}

const DAY = 24 * 60 * 60_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** When a paused one would run next, were it turned on now. */
export const nextOnceOn = (routine: Planned, now: Date, reader?: string): string | null =>
  nextWords({ ...routine, state: "active", nextRunAt: routine.nextRunAt ?? new Date(0).toISOString() }, now, reader);

/**
 * "today at 5:00 PM", "tomorrow", "on Friday", "on January 4": when it runs next, null for never. Past today
 * the time is left out where the schedule beside it says it already, and where that schedule goes by
 * another clock the time is the reader's: "on January 4 at 7:38 AM your time".
 */
export function nextWords(routine: Planned, now: Date, reader: string = localTimeZone()): string | null {
  const at = nextStart(routine, now);
  if (!at) return null;
  const then = zonedParts(at, reader);
  const today = zonedParts(now, reader);
  const day = (parts: typeof then) => Date.UTC(parts.year, parts.month - 1, parts.day) / DAY;
  const ahead = day(then) - day(today);

  const schedules = routine.triggers.filter((trigger) => trigger.kind === "schedule");
  const elsewhere = schedules.some(({ timeZone }) => {
    const there = zonedParts(at, timeZone);
    return there.hour !== then.hour || there.minute !== then.minute;
  });
  const said = schedules.length === 1 && !elsewhere && /^\d+ \d+ /.test(schedules[0]!.cron.trim().replace(/\s+/g, " "));
  const time = `at ${clock(then.hour, then.minute)}${elsewhere ? " your time" : ""}`;

  if (ahead <= 0) return `today ${time}`;
  const when = ahead === 1 ? "tomorrow" : ahead < 7 ? `on ${DAYS[then.weekday]}` : `on ${MONTHS[then.month - 1]} ${then.day}${ahead > 366 ? `, ${then.year}` : ""}`;
  return said ? when : `${when} ${time}`;
}

/** "Next on January 4", "Next, tomorrow": what `nextWords` says, on a line of its own. */
export const nextLine = (words: string | null): string | null => words && `Next${words.startsWith("on ") ? "" : ","} ${words}`;
