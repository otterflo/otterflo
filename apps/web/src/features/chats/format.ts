import type { RunUsage } from "./run-types";

/** "Alex Morgan" → "Alex". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "Now", "4 min ago", "2 h ago", "Yesterday", "Mon", "Nov 3". */
export function timeAgo(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const then = new Date(iso);
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 45) return "Now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24 && then.getDate() === now.getDate()) return `${hours} h ago`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (then.toDateString() === yesterday.toDateString()) return "Yesterday";
  if (now.getTime() - then.getTime() < 6 * 24 * 3600 * 1000) return then.toLocaleDateString("en-US", { weekday: "short" });
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "now", "4m", "2h", "3d", "Nov 3": short enough for a list's right edge. */
export function shortTimeAgo(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const then = new Date(iso);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "10:42", for things that happened today. */
export function clockTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: false });
}

export function isToday(iso: string | null | undefined, now: Date = new Date()): boolean {
  if (!iso) return false;
  const date = new Date(iso);
  return date.toDateString() === now.toDateString();
}

/** "1,240 tokens · $0.02 · 2 min". Nothing for a run that used nothing. */
export function usageLine(usage: RunUsage | null | undefined, durationMs?: number | null): string {
  const parts: string[] = [];
  const tokens = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
  if (tokens > 0) parts.push(`${tokens.toLocaleString("en-US")} ${tokens === 1 ? "token" : "tokens"}`);
  const cost = usage?.costCents;
  if (typeof cost === "number" && cost > 0) parts.push(cost < 1 ? "under $0.01" : `$${(cost / 100).toFixed(2)}`);
  if (durationMs !== null && durationMs !== undefined && durationMs >= 1000) parts.push(duration(durationMs));
  return parts.join(" · ");
}

/** "40 s", "2 min", "1 h 5 min". */
export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** Time left until `iso`: "4:59", or null once it passed. */
export function timeLeft(iso: string | null | undefined, now: number = Date.now()): { ms: number; label: string } | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return { ms, label: `${minutes}:${String(seconds).padStart(2, "0")}` };
}

/** "8:51 AM" today, "tomorrow, 8:51 AM", "Nov 28, 8:51 AM": until when something waits. */
export function untilTime(iso: string, now: Date = new Date()): string {
  const ends = new Date(iso);
  // ICU puts a narrow no-break space before AM and PM; text reads with a plain one.
  const time = ends.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  if (ends.toDateString() === now.toDateString()) return time;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const day = ends.toDateString() === tomorrow.toDateString() ? "tomorrow" : ends.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

/** "/Marketing/Launch/plan.md" → "plan.md". */
export function baseName(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

/** "/Marketing/Launch/plan.md" → "Marketing / Launch". */
export function folderLabel(path: string): string {
  return path.split("/").filter(Boolean).slice(0, -1).join(" / ");
}
