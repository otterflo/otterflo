import { firstName } from "@/lib/storage/authors";

/*
 * Dates, times and money as the task screens show them: "Dec 4", "4 min ago", "$0.40".
 */

export { firstName };

/** Today as YYYY-MM-DD in local time, to compare with due dates. */
export function todayIso(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** A date such as `2026-12-04` as "Dec 4", with the year when it isn't this year. */
export function formatDay(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(year !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** How late an overdue date is: "1 day late", "3 days late". */
export function lateBy(iso: string, now: Date = new Date()): string | undefined {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return undefined;
  const due = new Date(year, month - 1, day);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today.getTime() - due.getTime()) / 86_400_000);
  if (days <= 0) return undefined;
  return days === 1 ? "1 day late" : `${days} days late`;
}

/** "just now", "4 min ago", "2 hours ago", "Yesterday", then "Nov 28". */
export function timeAgo(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const then = new Date(iso);
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (Number.isNaN(seconds)) return "";
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (then >= yesterday) return "Yesterday";
  return then.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(then.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** A running time: "12s", "4m", "1h 5m". */
export function elapsed(fromIso: string | null | undefined, now: Date = new Date()): string {
  if (!fromIso) return "";
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(fromIso).getTime()) / 1000));
  if (Number.isNaN(seconds)) return "";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

/** A run's length: "6 min", "under a minute", "1 h 5 min". */
export function duration(fromIso: string | null | undefined, toIso: string | null | undefined, now: Date = new Date()): string {
  if (!fromIso) return "";
  const end = toIso ? new Date(toIso) : now;
  const minutes = Math.round((end.getTime() - new Date(fromIso).getTime()) / 60_000);
  if (Number.isNaN(minutes)) return "";
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/** Cents as dollars: 40 → "$0.40", 500 → "$5". */
export function dollars(cents: number): string {
  const value = cents / 100;
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

/** "1 file", "3 files". */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The last part of a path: `/Marketing/faq.md` → `faq.md`. */
export function baseName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** A path without its leading slash, segments joined with " / ": "Marketing / Spring launch". */
export function folderLabel(path: string): string {
  return path.split("/").filter(Boolean).join(" / ");
}

/** A path relative to a folder: `tasks/MKT-12 Draft launch emails.md`. */
export function relativePath(path: string, folder: string | null | undefined): string {
  if (folder && path.startsWith(`${folder}/`)) return path.slice(folder.length + 1);
  return path.replace(/^\/+/, "");
}

/**
 * A friendly model name: `claude-opus-5-5` → "Opus 5.5", `gpt-6.2-sol` → "GPT-6.2 Sol",
 * `gemini-4-carbon` → "Gemini 4 Carbon". Unknown ids come back as they are.
 */
export function modelLabel(id: string): string {
  // Auto's id (contracts/model-routing.md): the built-in agent picks the model.
  if (id === "auto") return "Auto";
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id);
  if (claude) return `${capitalize(claude[1]!)} ${claude[2]}.${claude[3]}`;
  const gpt = /^gpt-([\d.]+)(?:-([a-z]+))?$/.exec(id);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${capitalize(gpt[2])}` : ""}`;
  if (/^(gemini|mistral)-/.test(id)) {
    return id
      .split("-")
      .map((part) => (/^\d/.test(part) ? part : capitalize(part)))
      .join(" ");
  }
  return id;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}
