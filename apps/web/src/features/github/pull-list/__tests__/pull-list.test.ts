import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { RepoMount } from "../../types";
import type { PullList, PullListFilters, PullRow, PullViewCounts } from "../types";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({ workspace: { id: "ws_1", slug: "acme", name: "Acme", role: "owner" }, me: "u1" }),
}));
vi.mock("@/shell/use-open-item", () => ({
  useOpenItem: () => ({ href: (item: { number: number }) => `/w/acme/repos/acme-api-m1/pulls/${item.number}`, open: () => undefined }),
}));
const preview = { on: true };
vi.mock("../../git-preview", () => ({ gitPreview: () => preview.on }));

const { createPullListApi, DEFAULT_PULL_FILTERS, pullListKeys, pullListSearch, pullViewsSearch } = await import("../api");
const { checksLane, countText, emptyText, initials, rangeText, reviewLane, rowWho, updatedText, viewLabel } = await import("../format");
const { PullListTab } = await import("../pull-list-tab");

const now = new Date("2026-12-18T12:00:00Z");
const mount: RepoMount = { id: "m1", teamId: "t1", path: "/Engineering/api", name: "api", repo: "acme/api", defaultBranch: "main", status: "connected" };

const row = (number: number, patch: Partial<PullRow> = {}): PullRow => ({
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/acme/api/pull/${number}`,
  state: "open",
  draft: false,
  branch: `otterflo/ACME-${number}-work`,
  baseBranch: "main",
  author: { login: "otterflo[bot]", name: null, avatarUrl: null, kind: "bot" },
  openedFor: { userId: "u1", name: "Alex Morgan" },
  checks: { state: "passed", total: 3, passed: 3, failed: 0, running: 0 },
  review: "approved",
  comments: 2,
  createdAt: "2026-12-17T09:00:00Z",
  updatedAt: "2026-12-18T10:00:00Z",
  ...patch,
});

const list = (patch: Partial<PullList> = {}): PullList => ({
  items: [
    row(1482, { title: "Retry-After on rate-limited pricing calls", checks: { state: "failed", total: 3, passed: 2, failed: 1, running: 0 }, review: "review_required", comments: 3 }),
    row(1475, {
      title: "Webhook signatures on unicode bodies",
      branch: "dana/webhook-unicode",
      author: { login: "danabrooks", name: "Dana Brooks", avatarUrl: null, kind: "person" },
      openedFor: null,
      checks: { state: "running", total: 2, passed: 1, failed: 0, running: 1 },
      review: "changes_requested",
    }),
    row(1468, { title: "Pricing page copy for the spring launch", draft: true, review: null, author: { login: "samtaylor", name: "Sam Taylor", avatarUrl: null, kind: "person" }, openedFor: null }),
  ],
  total: 132,
  offset: 0,
  pageSize: 25,
  prevCursor: null,
  nextCursor: "c2",
  counts: { open: 132, closed: 1204 },
  viewer: { login: "alexmorgan", needsReconnect: false },
  fallback: null,
  checksUnavailable: null,
  ...patch,
});

const COUNTS: PullViewCounts = { review: 6, mine: 9, agents: 87, failing: 4 };

function render(element: ReactElement, filters: PullListFilters, data: PullList, counts: PullViewCounts | null): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(pullListKeys.list("ws_1", "m1", filters), data);
  if (counts) client.setQueryData(pullListKeys.views("ws_1", "m1", filters), counts);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

const tab = (data: PullList, filters: PullListFilters = DEFAULT_PULL_FILTERS, counts: PullViewCounts | null = COUNTS) =>
  render(createElement(PullListTab, { mount, filters, onFilters: () => undefined }), filters, data, counts);

describe("the list's request", () => {
  it("asks for only what differs from the defaults", () => {
    expect(pullListSearch(DEFAULT_PULL_FILTERS)).toBe("");
    expect(pullListSearch({ ...DEFAULT_PULL_FILTERS, state: "closed", view: "mine", author: "samtaylor", checks: "failing", q: "  retry after ", sort: "oldest", cursor: "abc" })).toBe(
      "?state=closed&view=mine&author=samtaylor&checks=failing&q=retry+after&sort=oldest&cursor=abc",
    );
  });

  it("is one GET a page, on the repo's route, and the quick views' counts another", async () => {
    const calls: string[] = [];
    const api = createPullListApi(async (method, path) => {
      calls.push(`${method} ${path}`);
      return list() as never;
    });
    await api.list("m1", { ...DEFAULT_PULL_FILTERS, view: "agents" });
    await api.views("m1", { ...DEFAULT_PULL_FILTERS, view: "agents", state: "closed", q: "retry", sort: "oldest", cursor: "c2" });
    expect(calls).toEqual(["GET /v1/plugins/repos/m1/pull-request-list?view=agents", "GET /v1/plugins/repos/m1/pull-request-list/views?state=closed&q=retry"]);
  });

  it("keeps each page of each filter apart, under the repo's keys; the counts by state and filters alone", () => {
    expect(pullListKeys.list("ws_1", "m1", DEFAULT_PULL_FILTERS)).toEqual(["workspaces", "ws_1", "repos", "m1", "pull-list", ""]);
    expect(pullListKeys.list("ws_1", "m1", { ...DEFAULT_PULL_FILTERS, cursor: "c2" })).not.toEqual(pullListKeys.list("ws_1", "m1", DEFAULT_PULL_FILTERS));
    expect(pullListKeys.views("ws_1", "m1", { ...DEFAULT_PULL_FILTERS, view: "mine", sort: "comments", cursor: "c2" })).toEqual(pullListKeys.views("ws_1", "m1", DEFAULT_PULL_FILTERS));
    expect(pullViewsSearch({ ...DEFAULT_PULL_FILTERS, author: "samtaylor" })).toBe("?author=samtaylor");
  });
});

describe("the list's words (G12)", () => {
  it("counts with commas and pages as 1–25 of 132", () => {
    expect(countText(1204)).toBe("1,204");
    expect(rangeText({ offset: 0, total: 132, items: Array.from({ length: 25 }) as PullRow[] })).toBe("1–25 of 132");
    expect(rangeText({ offset: 125, total: 132, items: Array.from({ length: 7 }) as PullRow[] })).toBe("126–132 of 132");
  });

  it("names the views, All closed on Closed", () => {
    expect(viewLabel("all", "open")).toBe("All open");
    expect(viewLabel("all", "closed")).toBe("All closed");
    expect(viewLabel("review", "open")).toBe("Needs your review");
    expect(viewLabel("mine", "open")).toBe("Yours");
    expect(viewLabel("agents", "open")).toBe("From agents");
    expect(viewLabel("failing", "open")).toBe("Checks failing");
  });

  it("says each row's checks and review", () => {
    expect(checksLane({ state: "failed", total: 4, passed: 2, failed: 2, running: 0 })).toEqual({ text: "2 checks failed", tone: "failed" });
    expect(checksLane({ state: "failed", total: 3, passed: 2, failed: 1, running: 0 })?.text).toBe("1 check failed");
    expect(checksLane({ state: "running", total: 2, passed: 1, failed: 0, running: 1 })?.text).toBe("Checks running");
    expect(checksLane({ state: "passed", total: 2, passed: 2, failed: 0, running: 0 })?.text).toBe("Checks pass");
    expect(checksLane({ state: "none", total: 0, passed: 0, failed: 0, running: 0 })).toBeNull();
    expect(reviewLane({ draft: true, review: "approved", state: "open" })?.text).toBe("Draft");
    expect(reviewLane({ draft: false, review: "approved", state: "open" })?.text).toBe("Approved");
    expect(reviewLane({ draft: false, review: "changes_requested", state: "open" })?.text).toBe("Changes requested");
    expect(reviewLane({ draft: false, review: "review_required", state: "open" })?.text).toBe("Review needed");
    expect(reviewLane({ draft: false, review: "review_required", state: "closed" })).toBeNull();
    expect(reviewLane({ draft: false, review: null, state: "open" })).toBeNull();
  });

  it("names who a row is for: Otterflo for a person, else its author", () => {
    expect(rowWho({ openedFor: { userId: "u1", name: "Alex Morgan" }, author: { login: "otterflo[bot]", name: null, avatarUrl: null, kind: "bot" } })).toBe("Otterflo for Alex Morgan");
    expect(rowWho({ openedFor: null, author: { login: "danabrooks", name: "Dana Brooks", avatarUrl: null, kind: "person" } })).toBe("Dana Brooks");
    expect(rowWho({ openedFor: null, author: { login: "samtaylor", name: null, avatarUrl: null, kind: "person" } })).toBe("samtaylor");
    expect(initials("Alex Morgan")).toBe("AM");
    expect(initials("samtaylor")).toBe("SA");
  });

  it("says when a row was updated, as G12 does", () => {
    expect(updatedText("2026-12-18T10:00:00Z", now)).toBe("2 hours ago");
    expect(updatedText("2026-12-17T10:00:00Z", now)).toBe("yesterday");
    expect(updatedText("2026-12-12T10:00:00Z", now)).toBe("6 days ago");
    expect(updatedText("2026-10-30T10:00:00Z", now)).toBe("Oct 30");
  });

  it("says why the list is empty", () => {
    expect(emptyText({ ...DEFAULT_PULL_FILTERS }, "acme/api")).toBe("No open pull requests in acme/api.");
    expect(emptyText({ ...DEFAULT_PULL_FILTERS, state: "closed" }, "acme/api")).toBe("No closed pull requests in acme/api.");
    expect(emptyText({ ...DEFAULT_PULL_FILTERS, q: "retry" }, "acme/api")).toBe("Nothing matches these filters.");
    expect(emptyText({ ...DEFAULT_PULL_FILTERS, view: "failing" }, "acme/api")).toBe("Nothing matches these filters.");
  });
});

describe("the Pull requests tab (G12)", () => {
  it("has the filter bar, the quick views with their counts, and rows in fixed lanes", () => {
    const html = tab(list());
    expect(html).toContain("Open");
    expect(html).toContain("132");
    expect(html).toContain("Closed");
    expect(html).toContain("1,204");
    expect(html).toContain("Author");
    expect(html).toContain("Checks");
    expect(html).toContain('placeholder="Search pull requests"');
    expect(html).toContain("Recently updated");
    for (const words of ["All open", "Needs your review", "Yours", "From agents", "Checks failing", ">87<", ">6<", ">9<", ">4<"]) expect(html).toContain(words);
    expect(html).toContain("Retry-After on rate-limited pricing calls");
    expect(html).toContain("#1482");
    expect(html).toContain("otterflo/ACME-1482-work");
    expect(html).toContain("· Otterflo for Alex Morgan");
    expect(html).toContain("1 check failed");
    expect(html).toContain("Review needed");
    expect(html).toContain("Checks running");
    expect(html).toContain("Changes requested");
    expect(html).toContain("· Dana Brooks");
    expect(html).toContain(">Draft<");
    expect(html).toContain("1–3 of 132");
  });

  it("marks the view picked by color alone, never by weight", () => {
    const html = tab(list(), { ...DEFAULT_PULL_FILTERS, view: "failing" });
    const picked = /<button[^>]*aria-pressed="true"[^>]*>/.exec(html)?.[0] ?? "";
    const other = /<button[^>]*aria-pressed="false"[^>]*>/.exec(html)?.[0] ?? "";
    expect(picked).toContain("aria-pressed:bg-tint");
    expect(picked.match(/font-(medium|semibold|bold|normal)/g)).toEqual(other.match(/font-(medium|semibold|bold|normal)/g));
    expect(html).toMatch(/aria-pressed="true"[^>]*>Checks failing/);
  });

  it("opens a row's page in Otterflo in development, else GitHub in a new tab", () => {
    expect(tab(list())).toContain('href="/w/acme/repos/acme-api-m1/pulls/1482"');
    preview.on = false;
    try {
      const html = tab(list());
      expect(html).toContain('href="https://github.com/acme/api/pull/1482"');
      expect(html).toContain('target="_blank"');
    } finally {
      preview.on = true;
    }
  });

  it("pages: Previous off on the first page, Next on while there are more", () => {
    const first = tab(list());
    expect(first).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Previous/);
    expect(first).not.toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Next/);
    const last = tab(list({ offset: 125, prevCursor: "c5", nextCursor: null }), { ...DEFAULT_PULL_FILTERS, cursor: "c6" });
    expect(last).toContain("126–128 of 132");
    expect(last).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Next/);
  });

  it("without a GitHub account: Needs your review says Connect GitHub instead of a count, and picked, offers it", () => {
    const none = list({ viewer: { login: null, needsReconnect: false } });
    const counts = { review: null, mine: 2, agents: 87, failing: 4 };
    const html = tab(none, DEFAULT_PULL_FILTERS, counts);
    expect(html).toMatch(/Needs your review<span[^>]*>Connect GitHub</);
    const picked = tab(none, { ...DEFAULT_PULL_FILTERS, view: "review" }, counts);
    expect(picked).toContain("Connect GitHub to see the pull requests waiting for your review.");
    expect(picked).not.toContain("Retry-After on rate-limited pricing calls");
    expect(picked).not.toContain("Previous");
  });

  it("hides From agents when the server can't tell", () => {
    const html = tab(list(), DEFAULT_PULL_FILTERS, { ...COUNTS, agents: null });
    expect(html).not.toContain("From agents");
  });

  it("shows the rows while the quick views' counts haven't come (or were refused): the views without counts", () => {
    const html = tab(list(), DEFAULT_PULL_FILTERS, null);
    expect(html).toContain("Retry-After on rate-limited pricing calls");
    expect(html).toMatch(/All open<span[^>]*>132</);
    expect(html).toContain("Needs your review");
    expect(html).not.toMatch(/Needs your review<span/);
    expect(html).toContain("From agents");
  });

  it("says when nothing matches, with Clear filters", () => {
    const html = tab(list({ items: [], total: 0 }), { ...DEFAULT_PULL_FILTERS, q: "nothing" });
    expect(html).toContain("Nothing matches these filters.");
    expect(html).toContain("Clear filters");
    expect(html).not.toContain("of 0");
    const empty = tab(list({ items: [], total: 0, counts: { open: 0, closed: 0 } }));
    expect(empty).toContain("No open pull requests in acme/api.");
    expect(empty).not.toContain("Clear filters");
  });

  it("on Closed, rows show closed and merged marks", () => {
    const closed = list({ items: [row(1401, { state: "merged" }), row(1399, { state: "closed" })] });
    const html = tab(closed, { ...DEFAULT_PULL_FILTERS, state: "closed" });
    expect(html).toContain('aria-label="Merged"');
    expect(html).toContain('aria-label="Closed"');
    expect(html).toContain("All closed");
  });
});

describe("when GitHub refuses the list: never an empty tab", () => {
  const fallen = list({
    items: [
      row(1402, { title: "Drop the legacy endpoints", checks: { state: "none", total: 0, passed: 0, failed: 0, running: 0 }, review: null, comments: null }),
      row(1401, { title: "Tidy the billing module", openedFor: null, author: { login: "samtaylor", name: "Sam Taylor", avatarUrl: null, kind: "person" }, checks: { state: "none", total: 0, passed: 0, failed: 0, running: 0 }, review: null, comments: null }),
    ],
    total: 2,
    pageSize: 100,
    prevCursor: null,
    nextCursor: null,
    counts: { open: 2, closed: null },
    fallback: {
      reason: "permissions",
      message: "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
      url: "https://github.com/organizations/acme/settings/installations/9001",
      retryAt: null,
      detail: "FORBIDDEN at repository.list: Resource not accessible by integration",
    },
  });

  it("shows the open pull requests in the same rows, under a line saying why, with the link and GitHub's words under Details", () => {
    const html = tab(fallen, { ...DEFAULT_PULL_FILTERS, view: "mine", author: "samtaylor" }, null);
    expect(html).toContain('role="status"');
    expect(html).toContain("Otterflo&#x27;s GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.");
    expect(html).toMatch(/href="https:\/\/github.com\/organizations\/acme\/settings\/installations\/9001"[^>]*>Review on GitHub/);
    expect(html).toContain(">Details");
    expect(html).toContain("Drop the legacy endpoints");
    expect(html).toContain("· Sam Taylor");
    // The lanes the open list can't fill stay empty: no checks, review or comment count.
    expect(html).not.toContain("check failed");
    expect(html).not.toContain("Checks pass");
    expect(html).not.toContain("Approved");
    expect(html).not.toContain("comments\"");
    // Never the search limit.
    expect(html).not.toContain("search limit");
  });

  it("holds the filters and views while falling back: All open picked, the rest off, no paging", () => {
    const html = tab(fallen, { ...DEFAULT_PULL_FILTERS, view: "mine", author: "samtaylor", q: "retry" }, null);
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>All open<span[^>]*>2</);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Yours/);
    expect(html).not.toContain("Author: samtaylor");
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*placeholder="Search pull requests"|<input[^>]*placeholder="Search pull requests"[^>]*disabled=""/);
    expect(html).not.toContain("Previous");
    expect(html).not.toContain("Next");
  });

  it("says a rate limit's time, and nothing to accept", () => {
    const limited = list({ ...fallen, fallback: { reason: "rate_limited", message: "GitHub's search limit is used up until 14:02 UTC. Try again then.", url: null, retryAt: "2026-12-18T14:02:00Z", detail: null } });
    const html = tab(limited, DEFAULT_PULL_FILTERS, null);
    expect(html).toContain("GitHub&#x27;s search limit is used up until 14:02 UTC. Try again then.");
    expect(html).not.toContain("Review on GitHub");
    expect(html).not.toContain(">Details");
  });

  it("checks that can't be read: the rows, a quiet line with the link, and no Checks failing or Checks filter", () => {
    const html = tab(
      list({
        items: [row(1500, { checks: { state: "none", total: 0, passed: 0, failed: 0, running: 0 } })],
        checksUnavailable: {
          message: "Checks aren't shown. Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
          url: "https://github.com/organizations/acme/settings/installations/9001",
          detail: "FORBIDDEN at repository.list.nodes.0.commits.nodes.0.commit.statusCheckRollup: Resource not accessible by integration",
        },
      }),
      DEFAULT_PULL_FILTERS,
      { ...COUNTS, failing: null },
    );
    expect(html).toContain("Checks aren&#x27;t shown.");
    expect(html).toContain("Review on GitHub");
    expect(html).toContain("Pull request 1500");
    expect(html).not.toContain("Checks failing");
    expect(html).not.toMatch(/>Checks<svg/);
    // The views and filters still work.
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Yours/);
  });
});
