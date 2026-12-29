/*
 * Schedules (contracts/routines.md, "Schedule"): five-field cron in an IANA time zone. The editor's
 * presets (Every day, Weekdays, Weekly, Every few hours) write cron and read it back; anything else
 * stays as Cron. The API reads schedules with cron-parser; this reads the same five fields (numbers,
 * `*`, ranges, steps, lists, month and day names) to check them as the person types, say them in
 * words and list the next times. The API's check is the one that counts.
 */
import { zoneName } from "@/lib/time";

export const MIN_GAP_MINUTES = 5;

export interface CronFields {
  minute: number[];
  hour: number[];
  dayOfMonth: number[];
  month: number[];
  /** 0 is Sunday; 7 is read as 0. */
  dayOfWeek: number[];
  /** The day fields as written: when both are restricted, either one matching is enough. */
  dayOfMonthAny: boolean;
  dayOfWeekAny: boolean;
}

export type CronCheck = { ok: true; cron: string; fields: CronFields } | { ok: false; error: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

interface FieldSpec {
  name: string;
  min: number;
  max: number;
  names?: readonly string[];
  /** Names count from this number (months from 1, days from 0). */
  nameBase?: number;
}

const SPECS: readonly FieldSpec[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTHS, nameBase: 1 },
  { name: "day of week", min: 0, max: 7, names: DAYS, nameBase: 0 },
];

function value(text: string, spec: FieldSpec): number | null {
  if (/^\d+$/.test(text)) return Number(text);
  const index = spec.names?.indexOf(text.toLowerCase()) ?? -1;
  return index === -1 ? null : index + (spec.nameBase ?? 0);
}

/** One field's values, sorted, or an error in words. */
function readField(text: string, spec: FieldSpec): number[] | string {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const [range, stepText, extra] = part.split("/");
    if (extra !== undefined || range === undefined || range === "") return `"${text}" isn't a ${spec.name}`;
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || Number(stepText) < 1) return `"${part}" has a step that isn't a whole number`;
      step = Number(stepText);
    }
    let from: number;
    let to: number;
    if (range === "*") {
      from = spec.min;
      to = spec.name === "day of week" ? 6 : spec.max;
    } else {
      const [a, b, more] = range.split("-");
      if (more !== undefined || a === undefined) return `"${part}" isn't a ${spec.name}`;
      const start = value(a, spec);
      const end = b === undefined ? (stepText !== undefined ? spec.max : start) : value(b, spec);
      if (start === null || end === null) return `"${part}" isn't a ${spec.name}`;
      from = start;
      to = end;
    }
    if (from < spec.min || to > spec.max || from > to) return `"${part}" is out of range for the ${spec.name} (${spec.min}–${spec.max})`;
    for (let n = from; n <= to; n += step) values.add(spec.name === "day of week" && n === 7 ? 0 : n);
  }
  return [...values].sort((a, b) => a - b);
}

/**
 * Reads a schedule as the API checks it: five fields, never more often than every five minutes,
 * and one that can fire at all. Returns it with its spaces tidied.
 */
export function checkCron(cron: string): CronCheck {
  const parts = cron.trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5 || parts.some((part) => part.startsWith("@"))) {
    return { ok: false, error: "A schedule is five fields: minute, hour, day of month, month and day of week." };
  }
  const read: number[][] = [];
  for (let i = 0; i < 5; i++) {
    const field = readField(parts[i]!, SPECS[i]!);
    if (typeof field === "string") return { ok: false, error: field };
    read.push(field);
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = read as [number[], number[], number[], number[], number[]];
  const fields: CronFields = {
    minute,
    hour,
    dayOfMonth,
    month,
    dayOfWeek,
    dayOfMonthAny: parts[2] === "*" || parts[2] === "?",
    dayOfWeekAny: parts[4] === "*" || parts[4] === "?",
  };
  for (let i = 1; i < minute.length; i++) {
    if (minute[i]! - minute[i - 1]! < MIN_GAP_MINUTES) return { ok: false, error: `A schedule may run at most every ${MIN_GAP_MINUTES} minutes.` };
  }
  const wrap = 60 - minute.at(-1)! + minute[0]!;
  const nextHourFires = hour.some((h, i) => hour[i + 1] === h + 1) || (hour.includes(23) && hour.includes(0));
  if (wrap < MIN_GAP_MINUTES && nextHourFires) return { ok: false, error: `A schedule may run at most every ${MIN_GAP_MINUTES} minutes.` };
  if (fields.dayOfWeekAny && !dayOfMonth.some((day) => month.some((m) => day <= daysInMonth(2028, m)))) {
    return { ok: false, error: "That day never comes in those months." };
  }
  return { ok: true, cron: parts.join(" "), fields };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dayMatches(fields: CronFields, dayOfMonth: number, dayOfWeek: number): boolean {
  const dom = fields.dayOfMonth.includes(dayOfMonth);
  const dow = fields.dayOfWeek.includes(dayOfWeek);
  if (fields.dayOfMonthAny && fields.dayOfWeekAny) return true;
  if (fields.dayOfMonthAny) return dow;
  if (fields.dayOfWeekAny) return dom;
  return dom || dow;
}

// Time zones ---------------------------------------------------------------------------------

const formats = new Map<string, Intl.DateTimeFormat>();

function zoneFormat(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
    });
    formats.set(timeZone, format);
  }
  return format;
}

/** Whether the runtime knows a time zone by this IANA name. */
export function isTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    zoneFormat(timeZone);
    return true;
  } catch {
    return false;
  }
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 is Sunday. */
  weekday: number;
}

/** A moment's wall clock in a time zone. */
export function zonedParts(at: Date, timeZone: string): ZonedParts {
  const parts = zoneFormat(timeZone).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    weekday: DAYS.indexOf(get("weekday").toLowerCase().slice(0, 3)),
  };
}

/** How far a time zone's clock is ahead of UTC at a moment, in milliseconds. */
function offsetAt(at: number, timeZone: string): number {
  const p = zonedParts(new Date(at), timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return wall - Math.floor(at / 60_000) * 60_000;
}

/**
 * The moment a wall-clock time happens in a time zone, as the API's scheduler reads daylight
 * saving: a time that happens twice is the first one; a time the clocks skip lands an hour later
 * (02:30 becomes 03:30).
 */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const before = wall - offsetAt(wall - 12 * 3_600_000, timeZone);
  const after = wall - offsetAt(wall + 12 * 3_600_000, timeZone);
  const real = [before, after].filter((at) => at + offsetAt(at, timeZone) === wall);
  if (real.length) return new Date(Math.min(...real));
  return new Date(before);
}

/**
 * The next `count` times a schedule fires after `from`, in its time zone. Empty for a schedule
 * that can't be read. Looks up to four years ahead (29 February).
 */
export function nextTimes(cron: string, timeZone: string, from: Date, count = 3): Date[] {
  const check = checkCron(cron);
  if (!check.ok || !isTimeZone(timeZone)) return [];
  const { fields } = check;
  const start = zonedParts(from, timeZone);
  const times: Date[] = [];
  const seen = new Set<number>();
  for (let offset = 0; offset < 366 * 4 && times.length < count; offset++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + offset));
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!fields.month.includes(month) || !dayMatches(fields, day, date.getUTCDay())) continue;
    for (const hour of fields.hour) {
      for (const minute of fields.minute) {
        const at = zonedTime(year, month, day, hour, minute, timeZone);
        if (at.getTime() <= from.getTime() || seen.has(at.getTime())) continue;
        seen.add(at.getTime());
        times.push(at);
        if (times.length >= count) return times.sort((a, b) => a.getTime() - b.getTime());
      }
    }
  }
  return times.sort((a, b) => a.getTime() - b.getTime());
}

/** "London", "New York", "UTC": the place in an IANA name. */
export function zoneCity(timeZone: string): string {
  if (timeZone === "UTC" || timeZone === "Etc/UTC") return "UTC";
  return (timeZone.split("/").at(-1) ?? timeZone).replace(/_/g, " ");
}

/** "GMT", "GMT+1", "GMT-5": the zone's offset now. */
export function zoneOffsetLabel(timeZone: string, at: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" }).formatToParts(at);
    return parts.find((part) => part.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
}

/** The reader's own time zone, else UTC. */
export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Every time zone the runtime knows, UTC first. */
export function timeZones(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  return ["UTC", ...supported.filter((zone) => zone !== "UTC")];
}

/** The time zones that some words find: those whose city starts with them, then every other that has them. */
export function findZones(zones: readonly string[], words: string): string[] {
  const wanted = words.trim().toLowerCase();
  if (!wanted) return [...zones];
  const found = zones.filter((zone) => zone.toLowerCase().replace(/_/g, " ").includes(wanted));
  const isFirst = (zone: string) => zoneCity(zone).toLowerCase().startsWith(wanted);
  return [...found.filter(isFirst), ...found.filter((zone) => !isFirst(zone))];
}

// The editor's presets -----------------------------------------------------------------------

export type RepeatKind = "daily" | "weekdays" | "weekly" | "hours" | "cron";

export const REPEAT_KINDS: ReadonlyArray<{ kind: RepeatKind; label: string }> = [
  { kind: "daily", label: "Every day" },
  { kind: "weekdays", label: "Weekdays" },
  { kind: "weekly", label: "Weekly" },
  { kind: "hours", label: "Every few hours" },
  { kind: "cron", label: "Cron" },
];

/** Hours "Every few hours" offers. */
export const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12] as const;

/** The days in the editor's order, Monday first: 1–6, then 0 (Sunday). */
export const WEEK: ReadonlyArray<{ day: number; letter: string; short: string; long: string }> = [
  { day: 1, letter: "M", short: "Mon", long: "Monday" },
  { day: 2, letter: "T", short: "Tue", long: "Tuesday" },
  { day: 3, letter: "W", short: "Wed", long: "Wednesday" },
  { day: 4, letter: "T", short: "Thu", long: "Thursday" },
  { day: 5, letter: "F", short: "Fri", long: "Friday" },
  { day: 6, letter: "S", short: "Sat", long: "Saturday" },
  { day: 0, letter: "S", short: "Sun", long: "Sunday" },
];

const WEEKDAYS = [1, 2, 3, 4, 5];

export interface ScheduleDraft {
  repeat: RepeatKind;
  /** Days it runs on (0 is Sunday): all for Every day, Monday to Friday for Weekdays. */
  days: number[];
  /** "08:00". */
  time: string;
  /** For Every few hours. */
  everyHours: number;
  /** For Cron: the expression as typed. */
  cron: string;
  timeZone: string;
}

/** A new schedule: weekdays at 9:00 in the reader's time zone. */
export function defaultSchedule(timeZone: string = localTimeZone()): ScheduleDraft {
  return { repeat: "weekdays", days: [...WEEKDAYS], time: "09:00", everyHours: 2, cron: "0 9 * * 1-5", timeZone };
}

function parseTime(time: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

/** "8:38 AM": a clock time as every list and page says one. */
export function clock(hour: number, minute: number): string {
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** Days as cron writes them: runs of three or more as ranges ("1-5"), the rest listed. */
export function daysField(days: readonly number[]): string {
  const sorted = [...new Set(days.map((day) => (day === 7 ? 0 : day)))].sort((a, b) => a - b);
  if (sorted.length === 7) return "*";
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    if (j - i >= 2) parts.push(`${sorted[i]}-${sorted[j]}`);
    else for (let k = i; k <= j; k++) parts.push(String(sorted[k]));
    i = j + 1;
  }
  return parts.join(",");
}

/** The cron a draft makes; for Cron, what was typed. */
export function scheduleCron(draft: ScheduleDraft): string {
  const time = parseTime(draft.time) ?? { hour: 9, minute: 0 };
  switch (draft.repeat) {
    case "daily":
      return `${time.minute} ${time.hour} * * *`;
    case "weekdays":
      return `${time.minute} ${time.hour} * * 1-5`;
    case "weekly":
      return `${time.minute} ${time.hour} * * ${draft.days.length ? daysField(draft.days) : "1"}`;
    case "hours":
      return draft.everyHours <= 1 ? `${time.minute} * * * *` : `${time.minute} */${draft.everyHours} * * *`;
    case "cron":
      return draft.cron.trim().split(/\s+/).join(" ");
  }
}

const sameSet = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((value) => b.includes(value));

/** A schedule read back into the editor: the preset it matches, else Cron. */
export function scheduleDraft(cron: string, timeZone: string): ScheduleDraft {
  const tidy = cron.trim().split(/\s+/).join(" ");
  const base: ScheduleDraft = { ...defaultSchedule(timeZone), cron: tidy, timeZone };
  const check = checkCron(tidy);
  const parts = tidy.split(" ");
  if (!check.ok || parts.length !== 5) return { ...base, repeat: "cron" };
  const [minute, hour, dom, month, dow] = parts as [string, string, string, string, string];
  if (!/^\d+$/.test(minute) || dom !== "*" || month !== "*") return { ...base, repeat: "cron" };
  const m = Number(minute);
  if (hour === "*" && dow === "*") return { ...base, repeat: "hours", everyHours: 1, time: `00:${String(m).padStart(2, "0")}` };
  const step = /^\*\/(\d+)$/.exec(hour);
  if (step && dow === "*" && HOUR_STEPS.includes(Number(step[1]) as (typeof HOUR_STEPS)[number])) {
    return { ...base, repeat: "hours", everyHours: Number(step[1]), time: `00:${String(m).padStart(2, "0")}` };
  }
  if (!/^\d+$/.test(hour)) return { ...base, repeat: "cron" };
  const time = `${String(Number(hour)).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const days = check.fields.dayOfWeek;
  if (dow === "*") return { ...base, repeat: "daily", time, days: [0, 1, 2, 3, 4, 5, 6] };
  if (sameSet(days, WEEKDAYS)) return { ...base, repeat: "weekdays", time, days: [...WEEKDAYS] };
  return { ...base, repeat: "weekly", time, days };
}

/** What toggling a day does: Weekly with that day in or out; all seven read as Every day, Monday to Friday as Weekdays. */
export function toggleDay(draft: ScheduleDraft, day: number): ScheduleDraft {
  const current = draft.repeat === "daily" ? [0, 1, 2, 3, 4, 5, 6] : draft.repeat === "weekdays" ? [...WEEKDAYS] : draft.days;
  const days = current.includes(day) ? current.filter((value) => value !== day) : [...current, day];
  if (days.length === 0) return draft;
  if (days.length === 7) return { ...draft, repeat: "daily", days };
  if (sameSet(days, WEEKDAYS)) return { ...draft, repeat: "weekdays", days };
  return { ...draft, repeat: "weekly", days };
}

/** Switching the preset keeps the time and fills in its days. */
export function withRepeat(draft: ScheduleDraft, repeat: RepeatKind): ScheduleDraft {
  if (repeat === "cron") return { ...draft, repeat, cron: scheduleCron(draft) };
  const days = repeat === "daily" ? [0, 1, 2, 3, 4, 5, 6] : repeat === "weekdays" ? [...WEEKDAYS] : repeat === "weekly" && draft.days.length && draft.days.length < 7 ? draft.days : [1];
  return { ...draft, repeat, days };
}

// In words -----------------------------------------------------------------------------------

function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** "1st", "2nd", "15th". */
function ordinal(day: number): string {
  const suffix = day % 100 > 10 && day % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
  return `${day}${suffix}`;
}

/** On which days: "Daily", "Every weekday", "Mondays", "Mon, Wed and Fri", "The 1st of the month". */
function daysWords({ dayOfMonth, dayOfMonthAny, dayOfWeek, dayOfWeekAny }: CronFields): string | null {
  if (!dayOfMonthAny) return dayOfWeekAny && dayOfMonth.length <= 3 ? `The ${listWords(dayOfMonth.map(ordinal))} of the month` : null;
  if (dayOfWeekAny || dayOfWeek.length === 7) return "Daily";
  if (sameSet(dayOfWeek, WEEKDAYS)) return "Every weekday";
  if (sameSet(dayOfWeek, [0, 6])) return "Weekends";
  const days = WEEK.filter((entry) => dayOfWeek.includes(entry.day));
  return days.length === 1 ? `${days[0]!.long}s` : listWords(days.map((entry) => entry.short));
}

/** At what times of a day: "8:38 AM", "9:00 AM and 5:00 PM", "every 2 hours", "hourly from 9:00 AM to 5:00 PM". */
function timesWords(minuteField: string, hourField: string, { minute, hour }: CronFields): string | null {
  const step = (field: string, of: number) => {
    const every = /^\*\/(\d+)$/.exec(field);
    return every && of % Number(every[1]) === 0 ? Number(every[1]) : null;
  };
  const minutes = step(minuteField, 60);
  if (minutes) return hourField === "*" ? `every ${minutes} minutes` : null;
  if (!/^\d+$/.test(minuteField)) return null;
  const past = minute[0] ? ` at :${String(minute[0]).padStart(2, "0")}` : "";
  const hours = hourField === "*" ? 1 : step(hourField, 24);
  if (hours) return hours === 1 ? `every hour${past}` : `every ${hours} hours${past}`;
  if (/^\d+-\d+$/.test(hourField) && hour.length > 2) return `hourly from ${clock(hour[0]!, minute[0]!)} to ${clock(hour.at(-1)!, minute[0]!)}`;
  return hour.length <= 3 ? listWords(hour.map((each) => clock(each, minute[0]!))) : null;
}

/**
 * A schedule in words, without its time zone: "Mondays, 8:38 AM", "Daily, 7:00 AM", "Every weekday,
 * 8:00 AM", "Every 2 hours". Null for one that takes more than a few words.
 */
export function describeCron(cron: string): string | null {
  const check = checkCron(cron);
  if (!check.ok) return null;
  const [minute, hour, , month] = check.cron.split(" ") as [string, string, string, string, string];
  const days = month === "*" ? daysWords(check.fields) : null;
  const times = days && timesWords(minute, hour, check.fields);
  if (!days || !times) return null;
  return days === "Daily" && times.startsWith("every") ? times.charAt(0).toUpperCase() + times.slice(1) : `${days}, ${times}`;
}

/** Zones whose everyday name says which one it is: the others go by their city. */
const NAMED_ZONES = new Set(["Eastern", "Central", "Mountain", "Pacific", "Alaska", "UTC"]);

/** "Eastern", "London", "UTC": a schedule's time zone, as people there say it. */
export function zoneWords(timeZone: string): string {
  const name = isTimeZone(timeZone) ? zoneName(timeZone) : "";
  return NAMED_ZONES.has(name) ? name : zoneCity(timeZone);
}

/** "Every 2 hours" reads the same in every zone; "Mondays, every hour" doesn't. */
const ANY_ZONE = /^Every (hour|\d+ )/;

/** A schedule in words with its time zone: "Mondays, 8:38 AM Eastern". One that takes more than a few words stays cron. */
export function describeSchedule(cron: string, timeZone: string): string {
  const words = describeCron(cron);
  if (!words) return `${cron} (${zoneWords(timeZone)})`;
  return ANY_ZONE.test(words) ? words : `${words} ${zoneWords(timeZone)}`;
}

/** For a list: the time zone only when it isn't the reader's. */
export function shortSchedule(cron: string, timeZone: string, reader: string = localTimeZone()): string {
  const words = describeCron(cron);
  return words && (timeZone === reader || zoneWords(timeZone) === zoneWords(reader)) ? words : describeSchedule(cron, timeZone);
}

/**
 * The next times as the editor lists them, in the schedule's time zone, each without what the one before
 * it said: "Tue 24, 8:00 AM", "Wed 25"; "Tue 24, 8:00 AM", "10:00 AM"; and "Jan 4" once it is another month.
 */
export function nextLabels(times: readonly Date[], timeZone: string, now: Date = new Date()): string[] {
  const month = zonedParts(now, timeZone).month;
  const parts = times.map((at) => zonedParts(at, timeZone));
  return parts.map((p, index) => {
    const before = parts[index - 1];
    const name = p.month === month ? DAYS[p.weekday]! : MONTHS[p.month - 1]!;
    const day = `${name[0]!.toUpperCase()}${name.slice(1)} ${p.day}`;
    const time = clock(p.hour, p.minute);
    if (!before) return `${day}, ${time}`;
    if (p.month === before.month && p.day === before.day) return time;
    return p.hour === before.hour && p.minute === before.minute ? day : `${day}, ${time}`;
  });
}
