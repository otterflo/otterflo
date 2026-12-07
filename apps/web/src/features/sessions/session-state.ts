import { isApiError } from "@/lib/http/errors";
import type { AgentSession } from "./api";

/*
 * What W118 shows of a session, as plain data: the marker, "Paused since", how often to ask
 * again, the Start fresh copy, and what a refused Start fresh says. No word here names what the
 * agent runs in.
 */

export type MarkerState = "ready" | "paused" | "resuming";

/**
 * The header's marker: nothing without a live session. While a run works there (`working`) it
 * never says Ready: the run's own line says what the agent is doing, so only Resuming shows.
 */
export function markerOf(session: AgentSession | null | undefined, working = false): MarkerState | null {
  if (!session || session.endedAt || session.state === "gone") return null;
  if (working && session.state !== "resuming") return null;
  return session.state;
}

export const MARKER_LABELS: Record<MarkerState, string> = {
  ready: "Ready",
  paused: "Paused",
  resuming: "Resuming",
};

/** How often to ask again, in ms: false while there is no session (a new message asks). */
export function pollInterval(session: AgentSession | null | undefined): number | false {
  switch (markerOf(session)) {
    case "resuming":
      return 2_000;
    case "ready":
      return 15_000;
    case "paused":
      return 60_000;
    default:
      return false;
  }
}

/** "4:12 PM" today, "Nov 26, 4:12 PM" before. */
export function clockLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

/** The paused marker's tooltip: when it paused, and that nothing is lost. */
export function pausedTooltip(session: AgentSession, now: Date = new Date()): { title: string; note: string } {
  const since = session.stateSince ? clockLabel(session.stateSince, now) : "";
  return { title: since ? `Paused since ${since}` : "Paused", note: "Your next message picks up right here" };
}

/** Start fresh's words, for a chat or a task. */
export function startFreshCopy(kind: "chat" | "task") {
  return {
    item: "Start fresh",
    itemNote: `Keeps the ${kind}, clears the agent’s desk`,
    title: "Start fresh?",
    description: "The next message starts from a clean slate. It takes a little longer.",
    staysTitle: "Stays",
    stays: [kind === "chat" ? "This chat" : "This task", "Saved files", "Branch and commits"] as const,
    clearedTitle: "Cleared",
    cleared: ["Installed tools", "Unsaved scratch work", "Open programs"] as const,
    cancel: "Cancel",
    confirm: "Start fresh",
  };
}

/** What a refused Start fresh says: a run still going (`409`) in the API's own words. */
export function startFreshFailure(error: unknown): { title: string; description: string } {
  const fallback = "Something went wrong. Try again.";
  const said = isApiError(error) && error.message ? error.message : fallback;
  // Never pass on a word the screens don't use.
  const description = /sandbox/i.test(said) ? fallback : said;
  if (isApiError(error, "conflict") || (isApiError(error) && error.status === 409)) {
    return { title: "The agent is still working", description };
  }
  return { title: "Couldn't start fresh", description };
}
