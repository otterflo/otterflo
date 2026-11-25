import type { Runner, RunnerPresence } from "./types";

/*
 * A runner in words, as the boards write it (W99, W101): "Online", "Offline · last seen 12 min
 * ago", "Never connected"; its token as `ofrn_a1b2c3d…`; what it serves as chips. Plain functions,
 * tested on their own (__tests__/status.test.ts).
 */

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** Online, offline, or never connected (no `lastSeenAt`). */
export function presenceOf(runner: Pick<Runner, "status" | "lastSeenAt">): RunnerPresence {
  if (!runner.lastSeenAt) return "never";
  return runner.status === "online" ? "online" : "offline";
}

/** How long ago: "8 seconds ago", "12 min ago", "3 h ago", "2 days ago", then "Nov 12". */
export function agoText(iso: string, now: Date = new Date()): string {
  const elapsed = Math.max(0, now.getTime() - new Date(iso).getTime());
  if (elapsed < MINUTE) {
    const seconds = Math.max(1, Math.floor(elapsed / 1000));
    return seconds === 1 ? "1 second ago" : `${seconds} seconds ago`;
  }
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  const days = Math.floor(elapsed / DAY);
  if (days < 7) return days === 1 ? "yesterday" : `${days} days ago`;
  return MONTH_DAY.format(new Date(iso));
}

/** A span of minutes: "4 min", "under a minute", "2 h". */
export function minutesText(ms: number): string {
  if (ms < MINUTE) return "under a minute";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  return `${Math.floor(ms / HOUR)} h`;
}

/** The status line under a runner's name (W99). */
export function statusLine(runner: Pick<Runner, "status" | "lastSeenAt">, now: Date = new Date()): string {
  const presence = presenceOf(runner);
  if (presence === "never") return "Never connected";
  if (presence === "online") return "Online";
  return `Offline · last seen ${agoText(runner.lastSeenAt!, now)}`;
}

/** The short status word: "Online", "Offline", "Never connected". */
export function statusWord(presence: RunnerPresence): string {
  return presence === "online" ? "Online" : presence === "offline" ? "Offline" : "Never connected";
}

/** The start of its token, cut where the API cut it: `ofrn_a1b2c3d…`. */
export function tokenPreview(tokenStart: string | null | undefined): string {
  return tokenStart ? `${tokenStart}…` : "ofrn_…";
}

/** "v0.14.2", or "no version yet" before its first heartbeat. */
export function versionText(version: string | null | undefined): string {
  if (!version) return "no version yet";
  return /^\d/.test(version) ? `v${version}` : version;
}

/** Model providers as runners report them, for chips and sentences. */
const PROVIDERS: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  "openai-compatible": "Local models",
};

/** A provider's name on a chip: "Anthropic", "Local models" (an OpenAI-compatible address). */
export function providerChip(provider: string): string {
  return PROVIDERS[provider] ?? provider;
}

/** The API's own names, for the sentences it writes (contracts/remote-runners.md, "Where a run goes"). */
const API_PROVIDER_LABELS: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  "openai-compatible": "OpenAI-compatible",
};

export function providerLabel(provider: string): string {
  return API_PROVIDER_LABELS[provider] ?? provider;
}

/** "2 running", "1 waiting" (an offline runner's runs wait for it), or null with none. */
export function activeRunsText(runner: Pick<Runner, "activeRuns" | "status" | "lastSeenAt">): string | null {
  if (runner.activeRuns <= 0) return null;
  return presenceOf(runner) === "online" ? `${runner.activeRuns} running` : `${runner.activeRuns} waiting`;
}

/** "3 of 50 runners". */
export function countText(count: number, max: number): string {
  return `${count} of ${max} ${max === 1 ? "runner" : "runners"}`;
}

/** A name for a new runner, or why it can't have it: 1 to 60 characters, unique regardless of case. */
export function runnerNameProblem(name: string, taken: readonly string[] = []): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name it, so you can tell it apart in the “where” picker.";
  if (trimmed.length > 60) return "Use at most 60 characters.";
  if (taken.some((other) => other.toLowerCase() === trimmed.toLowerCase())) return `There's a runner called ${trimmed} already.`;
  return null;
}

/** "1 running · 1 waiting · 5 in the last day" for a runner's runs, leaving out what is none. */
export function runsSummary(runs: ReadonlyArray<{ status: string; createdAt: string }>, now: Date = new Date()): string {
  const running = runs.filter((run) => run.status === "running" || run.status === "waiting_approval").length;
  const waiting = runs.filter((run) => run.status === "queued").length;
  const day = runs.filter((run) => now.getTime() - Date.parse(run.createdAt) < DAY).length;
  return [running ? `${running} running` : null, waiting ? `${waiting} waiting` : null, `${day} in the last day`].filter(Boolean).join(" · ");
}
