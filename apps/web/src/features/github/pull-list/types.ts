// The repo page's pull request list (G12, contracts/github.md, "The repo page"):
// `GET /v1/plugins/repos/:mountId/pull-request-list`.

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
  checks: PullRowChecks;
  review: "approved" | "changes_requested" | "review_required" | null;
  comments: number;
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
  /** Open and closed pull requests with the filters, whatever the view. */
  counts: { open: number | null; closed: number | null };
  /** Each view's count in the state asked, with the filters: `review` is null without a GitHub account, `agents` when the server can't tell. */
  views: { all: number; review: number | null; mine: number; agents: number | null; failing: number };
  viewer: { login: string | null; needsReconnect: boolean };
}
