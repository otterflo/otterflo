/*
 * The words and states of the GitHub card and the pull request bar (contracts/github-accounts.md,
 * "Web" and "Callback error codes").
 */
import type { GithubAccount, GithubCallbackCode, GithubUnavailableReason } from "./types";

/** The card's state, as the spec's table names them (Connecting is the button's own). */
export type GithubCardState = "connected" | "not_connected" | "needs_reconnect" | "unavailable";

/**
 * A link that is active shows as connected whatever else is true: Disconnect always works. With
 * sign-in unavailable there is nothing to connect, so that comes before needing to reconnect.
 */
export function githubCardState(account: GithubAccount): GithubCardState {
  if (account.connection?.status === "active") return "connected";
  if (!account.available) return "unavailable";
  if (account.connection?.status === "needs_reconnect") return "needs_reconnect";
  return "not_connected";
}

const UNAVAILABLE: Record<GithubUnavailableReason, string> = {
  github_not_set_up: "GitHub isn't set up on this server.",
  no_oauth_client: "Ask your server's admin to add the GitHub App's client ID and secret.",
  service_off: "Otterflo Cloud's GitHub service is off for this server.",
  cloud_unreachable: "Otterflo Cloud can't be reached right now.",
};

/** Why there's no Connect button. */
export function unavailableText(reason: GithubAccount["reason"]): string {
  return (reason && UNAVAILABLE[reason]) ?? "GitHub sign-in isn't available on this server.";
}

const CALLBACK_ERRORS: Record<GithubCallbackCode, string> = {
  denied: "GitHub wasn't connected: you canceled on GitHub.",
  expired: "That took too long. Connect GitHub again.",
  wrong_person: "You came back signed in as someone else. Sign in as the person who started, then connect again.",
  // The address doesn't carry the login, so the spec's "alexmorgan is connected…" says "That GitHub account".
  github_account_in_use: "That GitHub account is connected to another Otterflo account here. Disconnect it there first.",
  github_unavailable: "GitHub didn't answer. Try again in a minute.",
  failed: "GitHub couldn't be connected. Try again.",
};

/** The toast for `?github_account=error&code=<code>`; a code this version doesn't know reads as `failed`. */
export function callbackErrorText(code: string | null): string {
  return code && Object.hasOwn(CALLBACK_ERRORS, code) ? CALLBACK_ERRORS[code as GithubCallbackCode] : CALLBACK_ERRORS.failed;
}

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** "Connected Dec 17", with the year when it isn't this year's. */
export function connectedOnText(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Connected";
  return `Connected ${date.getFullYear() === now.getFullYear() ? MONTH_DAY.format(date) : MONTH_DAY_YEAR.format(date)}`;
}

export const CARD_DESCRIPTION = "Reviews, comments and merges you make in Otterflo show as you on GitHub.";
export const RECONNECT_TEXT = "Your GitHub sign-in ended. Connect again to act as yourself.";
export const AGENTS_FOOTER = "Agents keep working through the workspace's GitHub App.";

/** The Disconnect question's body, with the person's display name in the App's attribution. */
export function disconnectQuestion(name: string): string {
  return `Your reviews and merges in Otterflo stop showing as you. Comments go through the workspace's GitHub App as "${name} via Otterflo", and approving needs you to connect again.`;
}
