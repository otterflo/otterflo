/**
 * Short times and counts for the settings screens, written as the boards write them:
 * "Now", "5 min ago", "2 h ago", "Yesterday", "Mon", "Nov 3"; "Expires in 7 days"; "3 people".
 */

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Calendar days from `date` back to `now`: 0 today, 1 yesterday. */
function daysBefore(date: Date, now: Date): number {
  return Math.round((startOfDay(now) - startOfDay(date)) / DAY);
}

/** A past day: "Today", "Yesterday", "Mon" within the week, then "Nov 3" (with the year when it differs). */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const days = daysBefore(date, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return WEEKDAY.format(date);
  return date.getFullYear() === now.getFullYear() ? MONTH_DAY.format(date) : MONTH_DAY_YEAR.format(date);
}

/** When something last happened: "Now", "5 min ago", "2 h ago", then as `dayLabel`. No time: "Never". */
export function lastSeenLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  const elapsed = now.getTime() - date.getTime();
  if (elapsed < MINUTE) return "Now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (daysBefore(date, now) <= 0) return `${Math.floor(elapsed / HOUR)} h ago`;
  return dayLabel(iso, now);
}

/** An invitation's time left: "Expires in 7 days", "Expires in 5 h", "Expires in 20 min", "Expired". */
export function expiresLabel(iso: string, now: Date = new Date()): string {
  const left = new Date(iso).getTime() - now.getTime();
  if (left <= 0) return "Expired";
  if (left < HOUR) return `Expires in ${Math.max(1, Math.ceil(left / MINUTE))} min`;
  if (left < DAY) return `Expires in ${Math.ceil(left / HOUR)} h`;
  const days = Math.round(left / DAY);
  return days === 1 ? "Expires in 1 day" : `Expires in ${days} days`;
}

/** "1 person", "3 people". */
export function peopleLabel(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}
