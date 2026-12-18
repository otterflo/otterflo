import { plural } from "../format";
import type { PullList, PullListChecks, PullListFilters, PullListSort, PullListState, PullListView, PullRow } from "./types";

// The words of the repo page's pull request list (G12). Plain functions, tested without a DOM.

const NUMBER = new Intl.NumberFormat("en-US");

/** "1,204". */
export const countText = (count: number): string => NUMBER.format(count);

/** "1–25 of 132"; "0 of 0" never shows: an empty list has its own words. */
export function rangeText(list: Pick<PullList, "offset" | "total" | "items">): string {
  if (!list.items.length) return `0 of ${countText(list.total)}`;
  return `${countText(list.offset + 1)}–${countText(list.offset + list.items.length)} of ${countText(list.total)}`;
}

export const STATE_LABEL: Record<PullListState, string> = { open: "Open", closed: "Closed" };

/** The quick views, in G12's order. */
export const VIEWS: readonly PullListView[] = ["all", "review", "mine", "agents", "failing"];

/** A quick view's label: "All open", "All closed" on Closed. */
export function viewLabel(view: PullListView, state: PullListState): string {
  switch (view) {
    case "all":
      return state === "open" ? "All open" : "All closed";
    case "review":
      return "Needs your review";
    case "mine":
      return "Yours";
    case "agents":
      return "From agents";
    case "failing":
      return "Checks failing";
  }
}

export const CHECKS_LABEL: Record<PullListChecks, string> = { passing: "Passing", failing: "Failing", running: "Running" };

export const SORT_LABEL: Record<PullListSort, string> = { updated: "Recently updated", created: "Newest", oldest: "Oldest", comments: "Most commented" };

/** A row's checks lane: its words and tone; nothing for a pull request without checks. */
export function checksLane(checks: PullRow["checks"]): { text: string; tone: "failed" | "running" | "passed" } | null {
  switch (checks.state) {
    case "failed":
      return { text: `${plural(checks.failed, "check")} failed`, tone: "failed" };
    case "running":
      return { text: "Checks running", tone: "running" };
    case "passed":
      return { text: "Checks pass", tone: "passed" };
    case "none":
      return null;
  }
}

/** A row's review lane: Draft wins, then GitHub's decision. */
export function reviewLane(row: Pick<PullRow, "draft" | "review" | "state">): { text: string; tone: "draft" | "approved" | "changes" | "needed" } | null {
  if (row.draft && row.state === "open") return { text: "Draft", tone: "draft" };
  switch (row.review) {
    case "approved":
      return { text: "Approved", tone: "approved" };
    case "changes_requested":
      return { text: "Changes requested", tone: "changes" };
    case "review_required":
      return row.state === "open" ? { text: "Review needed", tone: "needed" } : null;
    default:
      return null;
  }
}

/** Who a row names: "Otterflo for Alex Morgan", else the author's name, else their login. */
export function rowWho(row: Pick<PullRow, "openedFor" | "author">): string {
  if (row.openedFor) return `Otterflo for ${row.openedFor.name}`;
  if (!row.author) return "Someone";
  return row.author.name?.trim() || row.author.login;
}

/** "AM" from "Alex Morgan"; "SA" from "samtaylor". */
export function initials(name: string): string {
  const words = name.replace(/\[bot\]$/i, "").trim().split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SHORT_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** When a row was updated, G12's way: "just now", "2 hours ago", "yesterday", "6 days ago", "Nov 30". */
export function updatedText(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  const age = now.getTime() - at.getTime();
  if (Number.isNaN(age)) return "";
  if (age < MINUTE) return "just now";
  if (age < HOUR) return `${plural(Math.floor(age / MINUTE), "minute")} ago`;
  if (age < DAY) return `${plural(Math.floor(age / HOUR), "hour")} ago`;
  if (age < 2 * DAY) return "yesterday";
  if (age < 30 * DAY) return `${Math.floor(age / DAY)} days ago`;
  return SHORT_DAY.format(at);
}

/** Whether any filter besides the state and the view is on. */
export function filtered(filters: Pick<PullListFilters, "author" | "checks" | "q">): boolean {
  return Boolean(filters.author || filters.checks || filters.q.trim());
}

/** The empty list's words. */
export function emptyText(filters: Pick<PullListFilters, "author" | "checks" | "q" | "state" | "view">, repo: string): string {
  if (filtered(filters) || filters.view !== "all") return "Nothing matches these filters.";
  return filters.state === "open" ? `No open pull requests in ${repo}.` : `No closed pull requests in ${repo}.`;
}
