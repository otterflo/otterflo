/*
 * When something happened, as every list, page and header says it: a clock time today, the weekday
 * within the week, then the date. Never how long ago, so two people looking at the same thing read
 * the same time. Plain functions that take `now`, so every case is tested.
 */

const DAY = 24 * 60 * 60_000;

/** Two computers' clocks can disagree by this much: a time that little ahead of ours just happened. */
const CLOCK_DRIFT = 10 * 60_000;

/** A moment. `wholeDay` is a day without a time, such as a due date: that day here, not midnight in London, and never with a clock time. */
interface Moment {
  date: Date;
  wholeDay: boolean;
}

function parsed(iso: string | null | undefined): Moment | null {
  if (!iso) return null;
  const wholeDay = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const date = new Date(wholeDay ? `${iso}T00:00` : iso);
  return Number.isNaN(date.getTime()) ? null : { date, wholeDay };
}

/** The calendar day a moment falls on, as a number of days, in `timeZone` or this computer's zone. */
function dayNumber(date: Date, timeZone?: string): number {
  if (!timeZone) return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date);
  const part = (type: string) => Number(parts.find((each) => each.type === type)?.value);
  return Math.round(Date.UTC(part("year"), part("month") - 1, part("day")) / DAY);
}

/** Midnights between two moments: 0 is today, 1 yesterday, -1 tomorrow. Counted in days, not hours: a day can have 23 or 25. */
function daysAgo({ date, wholeDay }: Moment, now: Date, timeZone?: string): number {
  const days = dayNumber(now, timeZone) - dayNumber(date, timeZone);
  return days < 0 && !wholeDay && date.getTime() - now.getTime() < CLOCK_DRIFT ? 0 : days;
}

/** A weekday can only name the six days on either side: a week away it would be today's. */
const inWeek = (days: number) => Math.abs(days) < 7;

// ICU puts a narrow no-break space before AM and PM; words are searched and compared with a plain one.
const clock = (date: Date, timeZone?: string) => date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone }).replace(/\s/g, " ");
const weekday = (date: Date, width: "short" | "long", timeZone?: string) => date.toLocaleDateString("en-US", { weekday: width, timeZone });

/** "Dec 3", with its year when that isn't this one. */
function calendar(date: Date, now: Date, { month = "short", timeZone }: { month?: "short" | "long"; timeZone?: string } = {}): string {
  const year = (each: Date) => each.toLocaleDateString("en-US", { year: "numeric", timeZone });
  return date.toLocaleDateString("en-US", { month, day: "numeric", timeZone, ...(year(date) !== year(now) ? { year: "numeric" } : {}) });
}

/** "8:12 AM" today, "Fri" within the week, "Dec 3", "Dec 3, 2025": the time in a narrow list. A day without a time is "Today". */
export function rowTime(iso: string | null | undefined, now: Date): string {
  const then = parsed(iso);
  if (!then) return "";
  const days = daysAgo(then, now);
  if (days === 0) return then.wholeDay ? "Today" : clock(then.date);
  return inWeek(days) ? weekday(then.date, "short") : calendar(then.date, now);
}

/** "8:12 AM", "Sun 4:40 PM", "Dec 3", "Dec 3, 2025": the time on a page and in a page's header. A day without a time is "Today" or "Sun". */
export function pageTime(iso: string | null | undefined, now: Date): string {
  const then = parsed(iso);
  if (!then) return "";
  if (then.wholeDay) return rowTime(iso, now);
  const days = daysAgo(then, now);
  if (days === 0) return clock(then.date);
  return inWeek(days) ? `${weekday(then.date, "short")} ${clock(then.date)}` : calendar(then.date, now);
}

/** "at 8:12 AM", "on Friday at 6:35 PM", "on December 3 at 9:00 AM": a moment inside a sentence ("You last looked on Friday at 6:35 PM"). */
export function atTime(iso: string | null | undefined, now: Date): string {
  const then = parsed(iso);
  if (!then) return "";
  const days = daysAgo(then, now);
  const time = then.wholeDay ? "" : `at ${clock(then.date)}`;
  if (days === 0) return time || "today";
  return ["on", inWeek(days) ? weekday(then.date, "long") : calendar(then.date, now, { month: "long" }), time].filter(Boolean).join(" ");
}

/** "Today", "Friday", "December 21", "December 3, 2025": the name of a day over what happened on it. */
export function dayTitle(iso: string | null | undefined, now: Date): string {
  const then = parsed(iso);
  if (!then) return "";
  const days = daysAgo(then, now);
  if (days === 0) return "Today";
  return inWeek(days) ? weekday(then.date, "long") : calendar(then.date, now, { month: "long" });
}

/**
 * A day's name over what happened on it, with the rest of the date beside it in quiet words: "Today" and
 * "Monday, December 28", "Friday" and "December 25", from a week back "December 3" and "Thursday".
 */
export function dayHeading(iso: string | null | undefined, now: Date): { name: string; rest: string } {
  const then = parsed(iso);
  if (!then) return { name: "", rest: "" };
  const days = daysAgo(then, now);
  const [day, date] = [weekday(then.date, "long"), calendar(then.date, now, { month: "long" })];
  if (days === 0) return { name: "Today", rest: `${day}, ${date}` };
  return inWeek(days) ? { name: day, rest: date } : { name: date, rest: day };
}

/** The same in one line, over a narrow list with every day of its own: "Today", "Friday, December 25", "Thursday, December 3, 2025". */
export function dayLine(iso: string | null | undefined, now: Date): string {
  const then = parsed(iso);
  if (!then) return "";
  return daysAgo(then, now) === 0 ? "Today" : `${weekday(then.date, "long")}, ${calendar(then.date, now, { month: "long" })}`;
}

/** "8:49 AM", whatever the day: for what stands under its day already. */
export function clockTime(iso: string | null | undefined): string {
  const then = parsed(iso);
  return !then || then.wholeDay ? "" : clock(then.date);
}

/** "Today, 11:55 AM", "Friday, 6:35 PM", "December 3, 9:00 AM": the moment of one change, on top of it. */
export function momentTitle(iso: string | null | undefined, now: Date): string {
  return [dayTitle(iso, now), clockTime(iso)].filter(Boolean).join(", ");
}

/**
 * What a list holds, by day: "Today", "Friday", then everything a week old and older under "Earlier",
 * which also has what has no time. The newest day comes first; in a day, things keep the order they came in.
 * No two days have the same title: one still ahead, as on a computer whose clock is behind, has its date.
 */
export function dayGroups<Item>(
  items: readonly Item[],
  timeOf: (item: Item) => string | null | undefined,
  now: Date,
): { title: string; items: Item[] }[] {
  const groups = new Map<number, { title: string; items: Item[] }>();
  for (const item of items) {
    const time = timeOf(item);
    const then = parsed(time);
    const days = then ? daysAgo(then, now) : Infinity;
    const day = days < 7 ? days : Infinity;
    const group = groups.get(day);
    if (group) group.items.push(item);
    else groups.set(day, { title: day === Infinity ? "Earlier" : then && day < 0 ? calendar(then.date, now, { month: "long" }) : dayTitle(time, now), items: [item] });
  }
  return [...groups].sort(([one], [other]) => one - other).map(([, group]) => group);
}

/**
 * When something has to be done: "Today", "Wed, Dec 30" for six days more, then "Jan 22", with its year
 * once that is more than six months away. `tone` says how to draw it: late is red. Something finished is
 * never late, so don't ask for it then.
 */
export function dueDay(due: string | null | undefined, now: Date): { text: string; tone: "today" | "late" | "plain" } {
  // The day as it is written, in every time zone, and whole: what is due tomorrow is not due today at 11:55 PM.
  const day = new Date(`${(due ?? "").slice(0, 10)}T00:00`);
  if (Number.isNaN(day.getTime())) return { text: "", tone: "plain" };
  const ahead = dayNumber(day) - dayNumber(now);
  if (ahead === 0) return { text: "Today", tone: "today" };
  if (ahead < 0) return { text: ahead === -1 ? "1 day late" : `${-ahead} days late`, tone: "late" };
  const far = day > new Date(now.getFullYear(), now.getMonth() + 6, now.getDate());
  const text = day.toLocaleDateString("en-US", {
    ...(inWeek(ahead) ? { weekday: "short" } : {}),
    month: "short",
    day: "numeric",
    ...(far ? { year: "numeric" } : {}),
  });
  return { text, tone: "plain" };
}

/** "Changed since Friday", "Changed since 9:05 AM", "Changed since Dec 3"; without a last visit, "Changed in the last 7 days". */
export function sinceTitle(since: string | null | undefined, now: Date): string {
  const then = parsed(since);
  if (!then) return "Changed in the last 7 days";
  const days = daysAgo(then, now);
  if (days === 0) return then.wholeDay ? "Changed today" : `Changed since ${clock(then.date)}`;
  return `Changed since ${inWeek(days) ? weekday(then.date, "long") : calendar(then.date, now)}`;
}

/** "38s", "4m 12s", "1h 04m": how long an agent has been at work, for a line that ticks. */
export function runTime(startedAt: string | null | undefined, now: Date | number): string {
  const started = parsed(startedAt);
  if (!started) return "";
  const seconds = Math.max(0, Math.floor((Number(now) - started.date.getTime()) / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${two(seconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h ${two(minutes % 60)}m`;
}

/** The zone, when this browser knows it: an older one can miss a zone's newer name. Else this computer's, whose name is then said. */
function knownZone(timeZone: string | undefined): string | undefined {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

/** "Eastern", "India Standard Time", "UTC": a time zone as people say it. Without one, this computer's. */
export function zoneName(timeZone?: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: knownZone(timeZone), timeZoneName: "longGeneric" }).formatToParts(at);
  const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "";
  // "GMT+00:00" is how it spells UTC.
  return name.replace(/^(Eastern|Central|Mountain|Pacific|Alaska|Atlantic) Time$/, "$1").replace(/^GMT\+00:00$/, "UTC");
}

/**
 * "8:41 AM Eastern", "Sun 4:40 PM Eastern", "Dec 3, 9:00 AM Eastern": a time in what leaves the
 * app (an email, a post, a schedule others go by), where whoever reads it may be in another zone.
 * `timeZone` is the zone it was planned in; without one, this computer's. A day without a time has no zone.
 */
export function withZone(iso: string | null | undefined, now: Date, timeZone?: string): string {
  const then = parsed(iso);
  if (!then) return "";
  if (then.wholeDay) return pageTime(iso, now);
  const zone = knownZone(timeZone);
  const days = daysAgo(then, now, zone);
  const time = `${clock(then.date, zone)} ${zoneName(zone, then.date)}`;
  if (days === 0) return time;
  return inWeek(days) ? `${weekday(then.date, "short", zone)} ${time}` : `${calendar(then.date, now, { timeZone: zone })}, ${time}`;
}
