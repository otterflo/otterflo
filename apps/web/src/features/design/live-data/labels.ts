/*
 * The words live data shows (W108): refresh intervals, the last run, the live layers bar, and
 * what each shape calls its fields.
 */
import type { Binding } from "@otterflo/design";

export type Refresh = Binding["refresh"];
export type Shape = Binding["shape"];

export const REFRESH_OPTIONS: readonly Refresh[] = ["manual", "hourly", "daily"];
export const SHAPE_OPTIONS: readonly Shape[] = ["value", "bars", "line", "table"];

const REFRESH_LABELS: Record<Refresh, string> = { manual: "Manual", hourly: "Every hour", daily: "Daily" };
const SHAPE_LABELS: Record<Shape, string> = { value: "Number", bars: "Bars", line: "Line", table: "Table" };

/** "Every hour". A binding without one is manual. */
export function refreshLabel(refresh: Refresh | null | undefined): string {
  return REFRESH_LABELS[refresh ?? "manual"] ?? REFRESH_LABELS.manual;
}

export function shapeLabel(shape: Shape): string {
  return SHAPE_LABELS[shape] ?? shape;
}

/** What a shape calls its label field, or null when it has none ("Bars" for bars, as W108 shows). */
export function labelFieldName(shape: Shape): string | null {
  switch (shape) {
    case "bars":
      return "Bars";
    case "line":
      return "Points";
    case "table":
      return "Rows";
    default:
      return null;
  }
}

/** A shape draws a label for each row, so it needs that column. */
export function needsLabel(shape: Shape): boolean {
  return shape === "bars" || shape === "line";
}

/** "9:00", "14:05": the local time, as the bar and the inspector show it. */
export function clockTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** The last run, "9:00 · 4 rows · 41 ms". Parts the result doesn't have are left out. */
export function lastRunLabel(result: { refreshedAt?: string | null; rows?: readonly unknown[] | null; ms?: number | null } | null | undefined): string | null {
  if (!result) return null;
  const parts: string[] = [];
  const time = clockTime(result.refreshedAt);
  if (time) parts.push(time);
  if (result.rows) parts.push(plural(result.rows.length, "row", "rows"));
  if (typeof result.ms === "number" && Number.isFinite(result.ms)) parts.push(`${Math.max(0, Math.round(result.ms)).toLocaleString("en-US")} ms`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** "2 live layers". */
export function liveLayersLabel(count: number): string {
  return plural(count, "live layer", "live layers");
}

/** The newest refresh among results, for "refreshed 9:00". */
export function latestRefresh(results: readonly { refreshedAt?: string | null }[]): string | null {
  let latest: { at: string; time: number } | null = null;
  for (const result of results) {
    if (!result.refreshedAt) continue;
    const time = new Date(result.refreshedAt).getTime();
    if (Number.isNaN(time)) continue;
    if (!latest || time > latest.time) latest = { at: result.refreshedAt, time };
  }
  return latest?.at ?? null;
}

/** "View as Sam": the first word of a name. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}
