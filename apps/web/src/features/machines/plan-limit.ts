/**
 * A run on the person's own Claude plan that hit the plan's limit (contracts/agent-runs.md, "A run
 * on the machine", step 6): `run.failed` carries `planLimit: { window, resetsAt }`, and the card
 * says which limit and when it resets, in the reader's own zone.
 */

const DAY_MS = 86_400_000;

/** The calendar day of an instant in a time zone, as a UTC midnight, for counting days. */
function dayOf(date: Date, timeZone?: string): number {
  return Date.parse(new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(date));
}

/**
 * "resets 3:40 PM", "resets tomorrow 9:00 AM", "resets Mon 9:00 AM" or "resets Dec 12", as the
 * Mac's card says it (features/desktop/mac-runs.ts). Kept here so run cards needn't load the
 * desktop app's bridge.
 */
export function resetsText(iso: string, now: Date = new Date(), timeZone?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  const days = Math.round((dayOf(at, timeZone) - dayOf(now, timeZone)) / DAY_MS);
  if (days <= 0) return `resets ${time}`;
  if (days === 1) return `resets tomorrow ${time}`;
  if (days <= 6) return `resets ${at.toLocaleDateString("en-US", { weekday: "short", timeZone })} ${time}`;
  return `resets ${at.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone })}`;
}

export interface PlanLimit {
  window: string;
  resetsAt: string | null;
}

const LIMITS: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "weekly limit",
  seven_day_opus: "weekly Opus limit",
  seven_day_sonnet: "weekly Sonnet limit",
};

/** `run.failed`'s `planLimit`, when it is one. */
export function planLimitOf(data: unknown): PlanLimit | null {
  const raw = data && typeof data === "object" ? (data as { planLimit?: unknown }).planLimit : null;
  if (!raw || typeof raw !== "object") return null;
  const limit = raw as { window?: unknown; resetsAt?: unknown };
  if (typeof limit.window !== "string") return null;
  return { window: limit.window, resetsAt: typeof limit.resetsAt === "string" ? limit.resetsAt : null };
}

/** "Your Claude plan's 5-hour limit ran out · resets 3:40 PM". */
export function planLimitLine(limit: PlanLimit, now: Date = new Date(), timeZone?: string): string {
  const which = LIMITS[limit.window] ?? (/^\d+_hour$/.test(limit.window) ? `${limit.window.split("_")[0]}-hour limit` : "limit");
  const resets = limit.resetsAt && Date.parse(limit.resetsAt) > now.getTime() ? resetsText(limit.resetsAt, now, timeZone) : "";
  return resets ? `Your Claude plan's ${which} ran out · ${resets}` : `Your Claude plan's ${which} ran out`;
}
