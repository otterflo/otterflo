import { describe, expect, it } from "vitest";
import { APP, APP_SLUG, drawAt, repo } from "@/features/code/__tests__/code-app";
import type { RepoPull } from "../../types";
import { createPullListApi, DEFAULT_PULL_FILTERS, pullListKeys, pullListSearch, pullViewsSearch } from "../api";
import { countText, emptyText, lineOf, lineOfOpen, pullTags, rangeText, VIEW_LABEL } from "../format";
import { PullListTab } from "../pull-list-tab";
import type { PullList, PullListFilters, PullRow, PullViewCounts } from "../types";
import { createElement } from "react";

const MOUNT = repo(APP, "acme-app", { defaultBranch: "main" });

const NO_CHECKS = { state: "none" as const, total: 0, passed: 0, failed: 0, running: 0 };
const person = (login: string, name: string | null) => ({ author: { login, name, avatarUrl: null, kind: "person" as const }, openedFor: null });

const row = (number: number, patch: Partial<PullRow> = {}): PullRow => ({
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/acme/acme-app/pull/${number}`,
  state: "open",
  draft: false,
  branch: `otterflo/DEV-${number}-work`,
  baseBranch: "main",
  author: { login: "otterflo[bot]", name: null, avatarUrl: null, kind: "bot" },
  openedFor: { userId: "u-sam", name: "Sam Taylor" },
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
    row(1475, { title: "Webhook signatures on unicode bodies", branch: "dana/webhook-unicode", ...person("danabrooks", "Dana Brooks"), checks: { state: "running", total: 2, passed: 1, failed: 0, running: 1 }, review: "changes_requested", comments: 1 }),
    row(1468, { title: "Pricing page copy for the spring launch", draft: true, review: null, ...person("caseyreed", "Casey Reed"), comments: 0 }),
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

/** The list as somebody sees it with these answers of the API's there. */
async function show(data: PullList, filters: PullListFilters = DEFAULT_PULL_FILTERS, counts: PullViewCounts | null = COUNTS, view?: "detailed") {
  const dom = await drawAt(`/repos/${APP_SLUG}`, () => createElement(PullListTab, { mount: MOUNT, filters, onFilters: () => undefined }), {
    view,
    seed: (client) => {
      client.setQueryData(pullListKeys.list("ws", APP, filters), data);
      if (counts) client.setQueryData(pullListKeys.views("ws", APP, filters), counts);
    },
  });
  const rows = dom.querySelector("ul")?.querySelectorAll("li") ?? [];
  const buttons = dom.querySelectorAll("button");
  const button = (words: string) => buttons.find((each) => each.textContent.startsWith(words));
  const views = dom.querySelector("[aria-label=Quick views]")!.querySelectorAll("button");
  return {
    text: dom.textContent,
    rows: rows.map((each) => each.textContent),
    links: rows.map((each) => each.querySelector("a")?.getAttribute("href")),
    tags: rows.map((each) => each.querySelectorAll("[data-slot=tag]").map((tag) => tag.textContent)),
    state: dom.querySelectorAll("[role=radio]").map((each) => [each.textContent, each.getAttribute("aria-checked") === "true"]),
    views: views.map((each) => [each.textContent, each.getAttribute("aria-pressed") === "true"]),
    viewClasses: views.map((each) => each.getAttribute("class") ?? ""),
    /** Whether a button is there, and can be pressed. */
    can: (words: string) => (button(words) ? button(words)!.getAttribute("disabled") === null : null),
    search: dom.querySelector("input")!,
    status: dom.querySelectorAll("[role=status]").map((each) => each.textContent).join(" "),
    link: (words: string) => dom.querySelectorAll("a").find((each) => each.textContent.includes(words))?.getAttribute("href") ?? null,
  };
}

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

describe("the list's words", () => {
  it("counts with commas and pages as 1–25 of 132", () => {
    expect(countText(1204)).toBe("1,204");
    expect(rangeText({ offset: 0, total: 132, items: Array.from({ length: 25 }) as PullRow[] })).toBe("1–25 of 132");
    expect(rangeText({ offset: 125, total: 132, items: Array.from({ length: 7 }) as PullRow[] })).toBe("126–132 of 132");
  });

  it("names the quick views, in order", () => {
    expect(Object.values(VIEW_LABEL)).toEqual(["Needs your review", "Yours", "From agents", "Checks failing"]);
  });

  it("says how each stands: what went wrong first, nothing about what GitHub didn't say", () => {
    const tags = (over: Partial<PullRow>) => pullTags(row(1, over)).map(({ tone, text }) => `${tone} ${text}`);
    expect(tags({ checks: { state: "failed", total: 4, passed: 2, failed: 2, running: 0 }, review: "changes_requested" })).toEqual(["red 2 checks failed", "gray Changes requested"]);
    expect(tags({ checks: { state: "failed", total: 3, passed: 2, failed: 1, running: 0 }, review: null })).toEqual(["red Check failed"]);
    expect(tags({ checks: { state: "running", total: 2, passed: 1, failed: 0, running: 1 }, review: "review_required" })).toEqual(["gray Needs a review", "gray Checks running"]);
    expect(tags({ review: "approved" })).toEqual(["green Approved"]);
    expect(tags({ draft: true, review: "approved" })).toEqual(["gray Draft"]);
    expect(tags({ checks: NO_CHECKS, review: null })).toEqual([]);
    // Once it is closed nobody waits for a review, or for its checks.
    expect(tags({ state: "closed", review: "review_required" })).toEqual(["gray Closed"]);
    expect(tags({ state: "merged", checks: { state: "running", total: 1, passed: 0, failed: 0, running: 1 } })).toEqual(["green Merged"]);
  });

  it("names who each is for: Otterflo for a person, else its author", () => {
    expect(lineOf(row(1)).by).toEqual({ agent: { id: "otterflo", name: "Otterflo" }, person: { userId: "u-sam", name: "Sam Taylor" } });
    expect(lineOf(row(1, person("danabrooks", "Dana Brooks"))).by).toEqual({ agent: null, person: { userId: null, name: "Dana Brooks" } });
    expect(lineOf(row(1, person("danabrooks", " "))).by.person?.name).toBe("danabrooks");
    expect(lineOf(row(1, { openedFor: null, author: { login: "renovate[bot]", name: null, avatarUrl: null, kind: "bot" } })).by.person?.name).toBe("renovate");
    expect(lineOf(row(1, { openedFor: null, author: null })).by.person?.name).toBe("Someone");
  });

  it("goes by the last change, else by when it was opened", () => {
    expect(lineOf(row(1)).at).toBe("2026-12-18T10:00:00Z");
    expect(lineOf(row(1, { updatedAt: null })).at).toBe("2026-12-17T09:00:00Z");
  });

  it("says the same from a server that only lists what is open, without what that doesn't know", () => {
    const pull: RepoPull = {
      number: 479,
      url: "https://github.com/acme/acme-app/pull/479",
      title: "Fix rounding",
      branch: "sam/rounding",
      by: { name: "Sam Taylor", agent: null },
      task: null,
      checks: [
        { name: "lint", status: "completed", conclusion: "failure", url: null },
        { name: "tests", status: "in_progress", conclusion: null, url: null },
        { name: "build", status: "completed", conclusion: "success", url: null },
      ],
    };
    const line = lineOfOpen(pull);
    expect(line).toMatchObject({ number: 479, state: "open", draft: false, review: null, comments: null, checks: { state: "failed", total: 3, failed: 1, running: 1, passed: 1 } });
    expect(pullTags(line).map(({ text }) => text)).toEqual(["Check failed"]);
  });

  it("says why the list is empty", () => {
    expect(emptyText({ ...DEFAULT_PULL_FILTERS }, "acme/acme-app")).toBe("No open pull requests in acme/acme-app.");
    expect(emptyText({ ...DEFAULT_PULL_FILTERS, state: "closed" }, "acme/acme-app")).toBe("No closed pull requests in acme/acme-app.");
    expect(emptyText({ ...DEFAULT_PULL_FILTERS, q: "retry" }, "acme/acme-app")).toBe("Nothing matches these filters.");
    expect(emptyText({ ...DEFAULT_PULL_FILTERS, view: "failing" }, "acme/acme-app")).toBe("Nothing matches these filters.");
  });
});

describe("the pull requests of a repository", () => {
  it("has the search, open and closed with their counts, the quick views with theirs, and a row for each", async () => {
    const page = await show(list());
    expect(page.state).toEqual([["Open 132", true], ["Closed 1,204", false]]);
    expect(page.views).toEqual([["Needs your review6", false], ["Yours9", false], ["From agents87", false], ["Checks failing4", false]]);
    expect(page.search.getAttribute("placeholder")).toBe("Search pull requests");
    for (const words of ["Author", "Checks", "Recently updated"]) expect(page.can(words)).toBe(true);
    expect(page.rows[0]).toContain("Retry-After on rate-limited pricing calls");
    expect(page.rows[0]).toContain("#1482");
    expect(page.rows[0]).toContain("Otterflo, for Sam Taylor");
    expect(page.rows[0]).toContain("3 comments");
    expect(page.tags).toEqual([["Check failed", "Needs a review"], ["Changes requested", "Checks running"], ["Draft"]]);
    expect(page.rows[1]).toContain("Dana Brooks");
    // Nobody commented on it: nothing is said about that. Its checks pass: a mark says so.
    expect(page.rows[2]).not.toContain("comment");
    expect(page.rows[2]).toContain("Checks pass");
    expect(page.text).toContain("1–3 of 132");
  });

  it("names each branch only with More detail on", async () => {
    expect((await show(list())).rows[1]).not.toContain("dana/webhook-unicode");
    expect((await show(list(), DEFAULT_PULL_FILTERS, COUNTS, "detailed")).rows[1]).toContain("dana/webhook-unicode");
  });

  it("marks the view picked by color alone, never by weight", async () => {
    const page = await show(list(), { ...DEFAULT_PULL_FILTERS, view: "failing" });
    expect(page.views.filter(([, on]) => on)).toEqual([["Checks failing4", true]]);
    expect(page.viewClasses[3]).toContain("aria-pressed:bg-selected");
    const weights = page.viewClasses.map((classes) => classes.match(/font-(medium|semibold|bold|normal)/g)?.join());
    expect(new Set(weights).size).toBe(1);
  });

  it("opens a row's page in Otterflo", async () => {
    const page = await show(list());
    expect(page.links[0]).toBe(`/w/acme/repos/${APP_SLUG}/pulls/1482`);
  });

  it("pages: Previous off on the first page, Next on while there are more, neither when one page holds them all", async () => {
    const first = await show(list());
    expect([first.can("Previous"), first.can("Next")]).toEqual([false, true]);
    const last = await show(list({ offset: 125, prevCursor: "c5", nextCursor: null }), { ...DEFAULT_PULL_FILTERS, cursor: "c6" });
    expect(last.text).toContain("126–128 of 132");
    expect([last.can("Previous"), last.can("Next")]).toEqual([true, false]);
    const only = await show(list({ total: 3, nextCursor: null }));
    expect([only.can("Previous"), only.can("Next")]).toEqual([null, null]);
  });

  it("without a GitHub account, Needs your review has no count and offers to connect", async () => {
    const none = list({ viewer: { login: null, needsReconnect: false } });
    const counts = { review: null, mine: 2, agents: 87, failing: 4 };
    expect((await show(none, DEFAULT_PULL_FILTERS, counts)).views[0]).toEqual(["Needs your review", false]);
    const picked = await show(none, { ...DEFAULT_PULL_FILTERS, view: "review" }, counts);
    expect(picked.text).toContain("Connect GitHub to see the pull requests waiting for your review.");
    expect(picked.can("Connect GitHub")).toBe(true);
    expect(picked.text).not.toContain("Retry-After on rate-limited pricing calls");
    expect(picked.can("Previous")).toBeNull();
  });

  it("hides From agents when the server can't tell", async () => {
    expect((await show(list(), DEFAULT_PULL_FILTERS, { ...COUNTS, agents: null })).views.map(([name]) => name)).toEqual(["Needs your review6", "Yours9", "Checks failing4"]);
  });

  it("shows the rows while the quick views' counts haven't come, or were refused", async () => {
    const page = await show(list(), DEFAULT_PULL_FILTERS, null);
    expect(page.rows).toHaveLength(3);
    expect(page.state[0]).toEqual(["Open 132", true]);
    expect(page.views.map(([name]) => name)).toEqual(["Needs your review", "Yours", "From agents", "Checks failing"]);
  });

  it("says no count of zero", async () => {
    expect((await show(list(), DEFAULT_PULL_FILTERS, { review: 0, mine: 0, agents: 3, failing: 0 })).views.map(([name]) => name)).toEqual(["Needs your review", "Yours", "From agents3", "Checks failing"]);
  });

  it("says when nothing matches, with Clear filters", async () => {
    const page = await show(list({ items: [], total: 0, nextCursor: null }), { ...DEFAULT_PULL_FILTERS, q: "nothing" });
    expect(page.text).toContain("Nothing matches these filters.");
    expect(page.can("Clear filters")).toBe(true);
    expect(page.text).not.toContain("of 0");
    const empty = await show(list({ items: [], total: 0, nextCursor: null, counts: { open: 0, closed: 0 } }));
    expect(empty.text).toContain("No open pull requests in acme/acme-app.");
    expect(empty.can("Clear filters")).toBeNull();
  });

  it("says of closed ones which were merged", async () => {
    const page = await show(list({ items: [row(1401, { state: "merged" }), row(1399, { state: "closed" })] }), { ...DEFAULT_PULL_FILTERS, state: "closed" });
    expect(page.tags).toEqual([["Merged"], ["Closed"]]);
    expect(page.state).toEqual([["Open 132", false], ["Closed 1,204", true]]);
  });
});

describe("when GitHub refuses the list: never an empty one", () => {
  const fallen = list({
    items: [row(1402, { title: "Drop the legacy endpoints", checks: NO_CHECKS, review: null, comments: null }), row(1401, { title: "Tidy the billing module", ...person("samtaylor", "Sam Taylor"), checks: NO_CHECKS, review: null, comments: null })],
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

  it("shows the open pull requests in the same rows, under a line saying why, with the link and GitHub's words", async () => {
    const page = await show(fallen, { ...DEFAULT_PULL_FILTERS, view: "mine", author: "samtaylor" }, null);
    expect(page.status).toContain("Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.");
    expect(page.link("Review on GitHub")).toBe("https://github.com/organizations/acme/settings/installations/9001");
    expect(page.text).toContain("Details");
    expect(page.rows[0]).toContain("Drop the legacy endpoints");
    expect(page.rows[1]).toContain("Sam Taylor");
    // What the open list doesn't know isn't said: no checks, no review, no comments.
    expect(page.tags).toEqual([[], []]);
    expect(page.rows.join()).not.toContain("Checks pass");
    expect(page.rows.join()).not.toContain("comment");
    // Never the search limit.
    expect(page.text).not.toContain("search limit");
  });

  it("holds the filters and views meanwhile: open ones, no filter, no paging", async () => {
    const page = await show(fallen, { ...DEFAULT_PULL_FILTERS, view: "mine", author: "samtaylor", q: "retry" }, null);
    expect(page.state).toEqual([["Open 2", true], ["Closed", false]]);
    expect(page.views.every(([, on]) => !on)).toBe(true);
    expect(page.can("Yours")).toBe(false);
    expect(page.text).not.toContain("Author: samtaylor");
    expect(page.search.getAttribute("disabled")).not.toBeNull();
    expect(page.search.getAttribute("value")).toBe("");
    expect([page.can("Previous"), page.can("Next")]).toEqual([null, null]);
  });

  it("says a rate limit's time, and nothing to accept", async () => {
    const limited = list({ ...fallen, fallback: { reason: "rate_limited", message: "GitHub's search limit is used up until 14:02 UTC. Try again then.", url: null, retryAt: "2026-12-18T14:02:00Z", detail: null } });
    const page = await show(limited, DEFAULT_PULL_FILTERS, null);
    expect(page.status).toContain("GitHub's search limit is used up until 14:02 UTC. Try again then.");
    expect(page.link("Review on GitHub")).toBeNull();
    expect(page.text).not.toContain("Details");
  });

  it("checks that can't be read: the rows, a quiet line with the link, and nothing that sorts by checks", async () => {
    const page = await show(
      list({
        items: [row(1500, { checks: NO_CHECKS })],
        checksUnavailable: {
          message: "Checks aren't shown. Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
          url: "https://github.com/organizations/acme/settings/installations/9001",
          detail: "FORBIDDEN at repository.list.nodes.0.commits.nodes.0.commit.statusCheckRollup: Resource not accessible by integration",
        },
      }),
      DEFAULT_PULL_FILTERS,
      { ...COUNTS, failing: null },
    );
    expect(page.status).toContain("Checks aren't shown.");
    expect(page.link("Review on GitHub")).not.toBeNull();
    expect(page.rows[0]).toContain("Pull request 1500");
    expect(page.views.map(([name]) => name)).toEqual(["Needs your review6", "Yours9", "From agents87"]);
    expect(page.can("Checks")).toBeNull();
    // The other views and filters still work.
    expect(page.can("Yours")).toBe(true);
  });
});
