import type { TagTone } from "@otterflo/ui/components/tag";
import type { MadeBy } from "@/features/code/change-view";
import { summarizeChecks } from "../format";
import type { RepoPull } from "../types";
import type { PullList, PullListChecks, PullListFilters, PullListSort, PullListState, PullListView, PullRow } from "./types";

// The words of a repository's pull request list. Plain functions, tested without a DOM.

const NUMBER = new Intl.NumberFormat("en-US");

/** "1,204". */
export const countText = (count: number): string => NUMBER.format(count);

/** "1–25 of 132"; "0 of 0" never shows: an empty list has its own words. */
export function rangeText(list: Pick<PullList, "offset" | "total" | "items">): string {
  if (!list.items.length) return `0 of ${countText(list.total)}`;
  return `${countText(list.offset + 1)}–${countText(list.offset + list.items.length)} of ${countText(list.total)}`;
}

export const STATE_LABEL: Record<PullListState, string> = { open: "Open", closed: "Closed" };

/** The quick views, in order. Without one it is all of them. */
export const VIEW_LABEL: Record<Exclude<PullListView, "all">, string> = { review: "Needs your review", mine: "Yours", agents: "From agents", failing: "Checks failing" };

export const CHECKS_LABEL: Record<PullListChecks, string> = { passing: "Passing", failing: "Failing", running: "Running" };

export const SORT_LABEL: Record<PullListSort, string> = { updated: "Recently updated", created: "Newest", oldest: "Oldest", comments: "Most commented" };

/** A login as GitHub allows it. */
export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** A pull request as its row draws it, from this list or from an older server's. */
export interface PullLine extends Pick<PullRow, "number" | "title" | "url" | "state" | "draft" | "branch" | "checks" | "review" | "comments"> {
  by: MadeBy & { agent: { id: string; name: string } | null };
  /** The person's picture on GitHub. */
  picture: string | null;
  at: string | null;
}

/** A bot's name without the ending GitHub gives it. */
const plainLogin = (login: string) => login.replace(/\[bot\]$/i, "");

export function lineOf(row: PullRow): PullLine {
  const { author, openedFor, updatedAt, createdAt, ...rest } = row;
  const name = author ? author.name?.trim() || plainLogin(author.login) : "Someone";
  return {
    ...rest,
    by: openedFor ? { agent: { id: "otterflo", name: "Otterflo" }, person: openedFor } : { agent: null, person: { userId: null, name } },
    picture: openedFor ? null : (author?.avatarUrl ?? null),
    at: updatedAt ?? createdAt,
  };
}

/** The same from a server that only lists what is open. */
export function lineOfOpen(pull: RepoPull): PullLine {
  const { state, failed, total } = summarizeChecks(pull.checks);
  const running = pull.checks.filter((check) => check.status !== "completed").length;
  return {
    number: pull.number,
    title: pull.title,
    url: pull.url,
    state: pull.state ?? "open",
    draft: pull.draft ?? false,
    branch: pull.branch,
    by: { agent: pull.by?.agent ?? null, person: pull.by ? { userId: null, name: pull.by.name } : null },
    picture: null,
    checks: { state, total, failed, running, passed: total - failed - running },
    review: null,
    comments: null,
    at: pull.updatedAt ?? pull.createdAt ?? null,
  };
}

/**
 * How it stands, what matters most first: in a narrow row only that one shows. Checks that pass are what
 * everybody expects, so a mark says them, not a tag. What GitHub didn't say isn't there.
 */
export function pullTags({ state, draft, checks, review }: Pick<PullLine, "state" | "draft" | "checks" | "review">): Array<{ tone: TagTone; text: string }> {
  const tags: Array<{ tone: TagTone; text: string }> = [];
  if (state === "merged") tags.push({ tone: "green", text: "Merged" });
  if (state === "closed") tags.push({ tone: "gray", text: "Closed" });
  if (checks.state === "failed") tags.push({ tone: "red", text: checks.failed === 1 ? "Check failed" : `${countText(checks.failed)} checks failed` });
  if (state !== "open") return tags;
  if (draft) tags.push({ tone: "gray", text: "Draft" });
  else if (review === "changes_requested") tags.push({ tone: "gray", text: "Changes requested" });
  else if (review === "approved") tags.push({ tone: "green", text: "Approved" });
  else if (review === "review_required") tags.push({ tone: "gray", text: "Needs a review" });
  if (checks.state === "running") tags.push({ tone: "gray", text: "Checks running" });
  return tags;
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
