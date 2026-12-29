/**
 * What a cloud machine's card and sign-in say (contracts/agent-runs.md, "A person's cloud
 * machine"). The screens say "Your cloud machine", never "sandbox", and "Otterflo, powered by
 * Claude"; no screen is named after Claude Code.
 */
import type { Machine, MachineEndReason, TerminalEndReason } from "./types";

const DAY_MS = 86_400_000;
/** From this long before Claude's sign-in ends, the card says to sign in again. */
export const RENEW_MS = 3 * DAY_MS;

export const MACHINE_NAME = "Your cloud machine";
export const POWERED_BY = "Otterflo, powered by Claude";

/** "December 2" in the reader's zone; with the year when it isn't this year's. */
export function dayText(iso: string, now: Date = new Date(), timeZone?: string): string {
  const at = new Date(iso);
  const sameYear = at.getFullYear() === now.getFullYear();
  return at.toLocaleDateString("en-US", { month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone });
}

/** `wait`: it waits for the person to sign in. `busy`: it is on its way by itself. */
export type StateTone = "ok" | "busy" | "wait" | "off";

/** The state beside the name: what it is doing now, and what kind of news that is. */
export function stateWord(machine: Pick<Machine, "state" | "signIn" | "off">): { text: string; tone: StateTone } {
  if (machine.off) return { text: "Off", tone: "off" };
  switch (machine.state) {
    case "creating":
      return { text: "Setting up", tone: "busy" };
    case "resuming":
      return { text: "Waking up", tone: "busy" };
    case "paused":
      return { text: "Paused", tone: machine.signIn === "signed_in" ? "ok" : "wait" };
    case "gone":
      return { text: "Gone", tone: "off" };
    default:
      return machine.signIn === "signing_in" ? { text: "Signing in", tone: "busy" } : machine.signIn === "signed_in" ? { text: "Ready", tone: "ok" } : { text: "Not signed in", tone: "wait" };
  }
}

/** "Signed in to Claude · Max · alex@acme.example". */
export function accountLine(machine: Pick<Machine, "signIn" | "account">): string {
  if (machine.signIn === "signing_in") return "Signing in to Claude…";
  if (machine.signIn !== "signed_in") return "Not signed in to Claude";
  const parts = ["Signed in to Claude", machine.account?.plan, machine.account?.email].filter((part): part is string => !!part);
  return parts.join(" · ");
}

/** "Your Claude sign-in ends on December 2. Sign in again before then.", from 3 days before. */
export function expiryWarning(machine: Pick<Machine, "signIn" | "account">, now: Date = new Date(), timeZone?: string): string | null {
  const ends = machine.signIn === "signed_in" ? machine.account?.loginExpiresAt : null;
  if (!ends) return null;
  const left = Date.parse(ends) - now.getTime();
  if (Number.isNaN(left) || left > RENEW_MS) return null;
  if (left <= 0) return "Your Claude sign-in in your cloud machine ended. Sign in again.";
  return `Your Claude sign-in ends on ${dayText(ends, now, timeZone)}. Sign in again before then.`;
}

/** Whether Sign in to Claude is offered: signed out, or within 3 days of the sign-in's end. */
export function maySignIn(machine: Pick<Machine, "state" | "signIn" | "account" | "off">, now: Date = new Date()): boolean {
  if (machine.state === "gone" || machine.off || machine.state === "creating") return false;
  if (machine.signIn === "signing_in") return false;
  return machine.signIn === "signed_out" || expiryWarning(machine, now) !== null;
}

const GONE: Record<MachineEndReason, string> = {
  forgotten: "You forgot your cloud machine. Set up a new one to run Claude Code on your own plan again.",
  expired: "Your cloud machine was removed after 30 days without use. Set it up again and sign in to Claude.",
  sandbox_lost: "Your cloud machine was lost. Set it up again and sign in to Claude.",
  access_lost: "Your cloud machine was removed when you left the workspace.",
  turned_off: "Your cloud machine was deleted after 7 days turned off. Set it up again once it's back on.",
};

export function goneLine(machine: Pick<Machine, "endReason">): string {
  return GONE[machine.endReason ?? "sandbox_lost"];
}

/** The line under the state: when it sleeps and wakes, how many runs it has going. */
export function activityLine(machine: Pick<Machine, "state" | "runs" | "signIn">): string | null {
  if (machine.state === "creating") return "Making it and installing Claude Code: about 15 seconds.";
  if (machine.runs.length) return machine.runs.length === 1 ? "1 run is going on it." : `${machine.runs.length} runs are going on it.`;
  if (machine.state === "paused") return "It sleeps between runs, and wakes in about a second for the next one.";
  if (machine.state === "resuming") return "Waking up for a run or a sign-in.";
  return null;
}

/** What the sign-in says once its terminal ended. */
export function endedLine(ended: { reason: TerminalEndReason; signIn: Machine["signIn"]; message: string | null }): { title: string; detail: string | null; ok: boolean } {
  if (ended.signIn === "signed_in") return { title: "Signed in to Claude", detail: "Runs you send to your cloud machine use your own Claude plan now.", ok: true };
  // A closed one with words: the API instance holding it stopped (a deploy), so the person starts again.
  if (ended.message) return { title: ended.reason === "closed" ? "The sign-in stopped" : "The sign-in didn't start", detail: ended.message, ok: false };
  switch (ended.reason) {
    case "closed":
      return { title: "Sign-in closed", detail: "Nothing changed. Sign in again whenever you're ready.", ok: false };
    case "expired":
      return { title: "The sign-in closed after 10 minutes", detail: "Sign in again, and paste the code claude.ai shows you before it closes.", ok: false };
    case "machine_gone":
      return { title: "Your cloud machine is gone", detail: "Set it up again, then sign in to Claude.", ok: false };
    default:
      return { title: "You're not signed in", detail: "The sign-in ended before Claude said yes. Check the code and sign in again.", ok: false };
  }
}
