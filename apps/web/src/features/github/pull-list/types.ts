// The repo page's pull request list (G12, contracts/github.md, "The repo page"):
// `GET /v1/plugins/repos/:mountId/pull-request-list`, and the quick views' counts,
// `GET …/pull-request-list/views`.

export type PullListState = "open" | "closed";
export type PullListView = "all" | "review" | "mine" | "agents" | "failing";
export type PullListChecks = "passing" | "failing" | "running";
export type PullListSort = "updated" | "created" | "oldest" | "comments";

/** What the tab asks for: the state, the quick view, the filters, the sort and the page. */
export interface PullListFilters {
  state: PullListState;
  view: PullListView;
  /** A GitHub login. */
  author: string | null;
  checks: PullListChecks | null;
  /** The search box's words. */
  q: string;
  sort: PullListSort;
  /** The page's cursor, from `nextCursor` or `prevCursor`; null for the first page. */
  cursor: string | null;
}

export interface PullRowAuthor {
  login: string;
  /** The member's Otterflo name when the login is theirs, else GitHub's name. */
  name: string | null;
  avatarUrl: string | null;
  kind: "person" | "bot";
}

export interface PullRowChecks {
  state: "passed" | "failed" | "running" | "none";
  total: number;
  passed: number;
  failed: number;
  running: number;
}

export interface PullRow {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  /** Its head. */
  branch: string;
  baseBranch: string;
  author: PullRowAuthor | null;
  /** Otterflo opened it for this person (its conversation's branch row): "Otterflo for Alex Morgan". */
  openedFor: { userId: string; name: string } | null;
  /** `none` when GitHub didn't say (no checks, or the list fell back, or checks can't be read): the lane stays empty. */
  checks: PullRowChecks;
  /** Null when there is none, or GitHub refused a field it is read from: the lane stays empty. */
  review: "approved" | "changes_requested" | "review_required" | null;
  /** Null when not known (the open list the page falls back to). */
  comments: number | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PullList {
  items: PullRow[];
  /** Rows in the view, state and filters asked. */
  total: number;
  /** The first row's place: 0 on the first page. */
  offset: number;
  pageSize: number;
  prevCursor: string | null;
  nextCursor: string | null;
  /** Open and closed pull requests with the filters, whatever the view; null when GitHub didn't say. */
  counts: { open: number | null; closed: number | null };
  viewer: { login: string | null; needsReconnect: boolean };
  /**
   * Set when GitHub refused the list: the rows are the open pull requests (the list the tab's count
   * comes from), without checks, review or comments; filters, views and paging are off. Absent from
   * a server from before 2026-12-18.
   */
  fallback?: PullListFallback | null;
  /** Set when the rows' checks can't be read (Checks or Commit statuses not accepted): Checks failing and the Checks filter are off. */
  checksUnavailable?: PullListNote | null;
}

export interface PullListFallback {
  reason: "permissions" | "rate_limited" | "forbidden" | "unreachable" | "failed";
  message: string;
  /** The installation's page on GitHub, where its owner accepts the permissions. */
  url: string | null;
  retryAt: string | null;
  /** GitHub's own words, for the notice's Details. */
  detail: string | null;
}

export interface PullListNote {
  message: string;
  url: string | null;
  detail: string | null;
}

/** The quick views' counts (`GET …/pull-request-list/views`): null where GitHub didn't say (or, for `review`, without a GitHub account). */
export interface PullViewCounts {
  review: number | null;
  mine: number | null;
  agents: number | null;
  failing: number | null;
}
