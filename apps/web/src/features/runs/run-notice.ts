/*
 * A notice the API adds to a run (`run.notice`, contracts/github.md, "Runs"): why a run that would
 * have had repo checkouts got none, as one sentence ready to show, and where to fix it. Chat run
 * views and task run cards show the last one, before the agent's work. Plain functions, tested on
 * their own.
 */

/** Why a run got no repo checkouts, in the API's words. */
export const REPO_NOTICE_REASONS = [
  "no_service_token",
  "github_not_set_up",
  "github_not_connected",
  "github_suspended",
  "git_proxy_no_public_address",
  "repos_removed",
] as const;
export type RepoNoticeReason = (typeof REPO_NOTICE_REASONS)[number];

export interface RunNotice {
  kind: "repos";
  reason: RepoNoticeReason;
  /** One plain sentence: "No repo checkouts in this run: GitHub isn't connected to this workspace." */
  text: string;
  /** Where it is fixed: Plugins › GitHub, or nowhere in the app. */
  link: "plugins_github" | null;
}

/** A `run.notice` event's data as a notice, or null when it isn't one the contract describes. */
export function parseRunNotice(raw: unknown): RunNotice | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  if (data.kind !== "repos") return null;
  const reason = typeof data.reason === "string" && (REPO_NOTICE_REASONS as readonly string[]).includes(data.reason) ? (data.reason as RepoNoticeReason) : null;
  const text = typeof data.text === "string" ? data.text.trim() : "";
  if (!reason || !text) return null;
  return { kind: "repos", reason, text, link: data.link === "plugins_github" ? "plugins_github" : null };
}
