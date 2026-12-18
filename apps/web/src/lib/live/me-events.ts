/*
 * The person's event stream in a browser (`GET /v1/me/events?only=github`, contracts/git-changes.md,
 * "Events"): one stream per tab while a changes panel, a Code tab or a pull request page is open,
 * so they update live, and their own polling while it is down.
 */

/** The events a browser gets: GitHub's only. */
export type GithubMeEventType = "github.branch.updated" | "github.changes.updated" | "github.pull.updated" | "github.account.updated";

/** Calls `handler` with each event of `type` for the signed-in person while the component is mounted. */
// stream D fills this in (specs/git-changes.md)
export function useMeEvent<T = Record<string, unknown>>(_type: GithubMeEventType, _handler: (data: T) => void): void {}
