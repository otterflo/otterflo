// Schedules (contracts/automations.md, "Schedule"): five-field cron expressions in an IANA time
// zone, read by cron-parser (with luxon underneath, so daylight saving time is right). Framework-free.
import { CronExpressionParser } from 'cron-parser';
import { LIMITS } from './automation-types.js';

/** Why a schedule can't be used, in words for a person. */
export class ScheduleError extends Error {}

/** Whether a time zone is one the runtime knows, by its IANA name. */
export function isTimeZone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const parse = (cron: string, timeZone: string, from: Date) => CronExpressionParser.parse(cron, { currentDate: from, tz: timeZone });

/**
 * Checks a schedule: five fields, a known time zone, and never more often than every
 * LIMITS.scheduleMinutes minutes. Returns the expression with its spaces tidied.
 */
export function checkSchedule(cron: string, timeZone: string): string {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5 || fields.some((field) => field.startsWith('@'))) {
    throw new ScheduleError('A schedule is five fields: minute, hour, day of month, month and day of week, such as "0 9 * * 1".');
  }
  if (!isTimeZone(timeZone)) throw new ScheduleError(`${timeZone} is not a time zone. Use an IANA name such as Europe/London, or UTC.`);
  const tidy = fields.join(' ');
  let expression: ReturnType<typeof parse>;
  try {
    expression = parse(tidy, timeZone, new Date());
  } catch (error) {
    throw new ScheduleError(`"${tidy}" is not a schedule cron can read: ${error instanceof Error ? error.message : String(error)}.`);
  }
  const minutes = [...expression.fields.minute.values].map(Number).sort((a, b) => a - b);
  const hours = [...expression.fields.hour.values].map(Number).sort((a, b) => a - b);
  const gap = LIMITS.scheduleMinutes;
  const tooOften = new ScheduleError(`A schedule may fire at most every ${gap} minutes. "${tidy}" fires more often.`);
  for (let i = 1; i < minutes.length; i++) if (minutes[i]! - minutes[i - 1]! < gap) throw tooOften;
  // The end of one hour and the start of the next, when both hours can fire.
  const wrap = 60 - minutes.at(-1)! + minutes[0]!;
  const nextHourFires = hours.some((hour, i) => hours[i + 1] === hour + 1) || (hours.includes(23) && hours.includes(0));
  if (wrap < gap && nextHourFires) throw tooOften;
  // A schedule that never fires (31 February) has nothing to wait for.
  try {
    expression.next();
  } catch {
    throw new ScheduleError(`"${tidy}" never fires.`);
  }
  return tidy;
}

/** The first slot strictly after `after`, or null when there is none. */
export function nextSlot(cron: string, timeZone: string, after: Date): Date | null {
  try {
    return parse(cron, timeZone, after).next().toDate();
  } catch {
    return null;
  }
}

/** The slots that are due by `now`, from `from` on: the latest, and the older ones (newest first, at most `keep`). */
export function dueSlots(cron: string, timeZone: string, from: Date, now: Date, keep: number = LIMITS.missedRecorded): { latest: Date | null; older: Date[] } {
  if (from.getTime() > now.getTime()) return { latest: null, older: [] };
  // prev() is strictly before its start, so start a millisecond after now to include a slot at now.
  const back = parse(cron, timeZone, new Date(now.getTime() + 1));
  const slots: Date[] = [];
  while (slots.length < keep + 1) {
    let slot: Date;
    try {
      slot = back.prev().toDate();
    } catch {
      break;
    }
    if (slot.getTime() < from.getTime()) break;
    slots.push(slot);
  }
  const [latest = null, ...older] = slots;
  return { latest, older };
}

/** A slot as people read it in the schedule's time zone: "Monday 23 November 09:00". */
export function slotText(slot: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(slot);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('weekday')} ${part('day')} ${part('month')} ${part('hour')}:${part('minute')}`;
}

/** The date and time of a moment in a time zone: `{ date: "2026-11-23", time: "09:00" }`. */
export function localDateTime(at: Date, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
}
