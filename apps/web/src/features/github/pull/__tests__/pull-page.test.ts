import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { PullPageTab } from "@/features/files/page-tabs";

const events = vi.hoisted(() => ({ handlers: new Map<string, (data: unknown) => void>() }));

// The event stream and the account bar are other streams' (stubs until they land): the page's use of them is what's tested.
vi.mock("@/lib/live/me-events", () => ({
  useMeEvent: (type: string, handler: (data: unknown) => void) => {
    events.handlers.set(type, handler);
  },
}));
vi.mock("@/features/github/accounts", () => ({
  ConnectGithubBar: ({ returnTo }: { returnTo: string }) => createElement("div", { "data-connect-bar": returnTo }),
  useGithubAccount: () => ({ data: undefined }),
}));

const { PullApiContext, pullKeys } = await import("../api");
const { createFakePullApi, fakeState, COMMITS, PAGE_G3, PAGE_G4, PULL_FILES, THREADS_G3, TIMELINE_G4, WHERE, CHECKS_G3 } = await import("../fixtures");
const { PullPage } = await import("../pull-page");
type PullPageShape = import("../types").PullPage;
type PullThreads = import("../types").PullThreads;

const api = createFakePullApi(fakeState(PAGE_G4));

/** A client with the page's reads already answered, as the API would. */
function seeded(page: PullPageShape, threads: PullThreads = THREADS_G3): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  const { workspaceId, mountId, number } = WHERE;
  client.setQueryData(pullKeys.page(workspaceId, mountId, number), page);
  client.setQueryData(pullKeys.threads(workspaceId, mountId, number), threads);
  client.setQueryData(pullKeys.files(workspaceId, mountId, number, page.headSha), PULL_FILES);
  client.setQueryData(pullKeys.timeline(workspaceId, mountId, number), { pages: [{ items: TIMELINE_G4, nextCursor: null }], pageParams: [null] });
  client.setQueryData(pullKeys.checks(workspaceId, mountId, number), { headSha: page.headSha, checks: page.checks.items });
  client.setQueryData(pullKeys.commits(workspaceId, mountId, number), { commits: COMMITS, total: COMMITS.length });
  return client;
}

function render(element: ReactElement, client: QueryClient): string {
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(PullApiContext.Provider, { value: api }, element)));
}

const page = (tab: PullPageTab, path: string | null = null, extra: Partial<{ repo: string; number: number; workspaceId: string }> = {}) =>
  createElement(PullPage, { ...WHERE, ...extra, tab, path, onTab: () => undefined, returnTo: "/w/acme/repos/acme-api-4f0e/pulls/318/files", repo: "acme/api", now: new Date("2026-12-17T15:00:00Z") });

const ENTITIES: Record<string, string> = { "#x27": "'", quot: '"', amp: "&", gt: ">", lt: "<" };

/** The markup with its tags taken out: every character outside a tag, as it is. */
function withoutTags(markup: string): string {
  let text = "";
  let inTag = false;
  for (const char of markup) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag) text += char;
  }
  return text;
}

/** The visible words: tags gone, entities read, spaces folded. */
function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    // One pass, so an entity's text is never read as another entity.
    .replace(/&(#x27|quot|amp|gt|lt);/g, (_, name: string) => ENTITIES[name] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

afterEach(() => {
  events.handlers.clear();
  vi.unstubAllGlobals();
});

describe("G3: the header, the bar and the Files tab", () => {
  const html = render(page("files", "src/middleware/rate-limit.ts"), seeded(PAGE_G3));
  const text = textOf(html);

  it("puts the repo link and Review changes under the title in a narrow pane, never over it", () => {
    const header = /<header data-slot="pull-header" class="([^"]*)"><div class="([^"]*)">/.exec(html);
    expect(header?.[1].split(" ")).toEqual(expect.arrayContaining(["flex-wrap", "justify-between"]));
    // The title's column takes the room left and shrinks to 16rem before the right column wraps.
    expect(header?.[2].split(" ")).toEqual(expect.arrayContaining(["min-w-0", "flex-1", "basis-64"]));
    expect(html).toMatch(/<div class="ml-auto flex shrink-0 flex-col items-end[^"]*">[^]*?Open in GitHub/);
  });

  it("lets the file list and the diff shrink to the page, so long lines scroll and the rail stays", () => {
    // Without min-w-0 the row grows to the diff's widest header and pushes Viewed and the rail off.
    expect(html).toMatch(/<div class="flex min-h-0 min-w-0 flex-1"><div class="flex w-\[248px\] shrink-0/);
  });

  it("draws the header: title, number, state, repo, Review changes as the viewer, branches and who opened it", () => {
    expect(text).toContain("Return Retry-After on rate-limited responses #318 Open");
    expect(text).toContain("acme/api · Open in GitHub");
    expect(html).toContain('href="https://github.com/acme/api/pull/318"');
    expect(text).toContain("Review changes");
    expect(text).toContain("as alexmorgan");
    expect(text).toContain("otterflo/ACME-142-retry-after main");
    expect(text).toContain("Otterflo for Alex Morgan · opened 20 min ago");
  });

  it("places the GitHub account bar under the header, coming back to the page", () => {
    expect(html).toContain('data-connect-bar="/w/acme/repos/acme-api-4f0e/pulls/318/files"');
    expect(html.indexOf("data-connect-bar")).toBeGreaterThan(html.indexOf("as alexmorgan"));
    expect(html.indexOf("data-connect-bar")).toBeLessThan(html.indexOf('role="tablist"'));
  });

  it("shows the tabs with their counts, Files selected", () => {
    expect(text).toContain("Conversation Files 3 Checks 3 Commits 2");
    expect(html).toMatch(/aria-selected="true"[^>]*>(?:(?!<\/button>).)*Files/);
  });

  it("lists the files with Viewed checkboxes and 1 of 3 viewed", () => {
    expect(text).toContain("1 of 3 viewed +33 −1");
    expect(html).toContain('aria-label="Viewed docs/errors.md"');
    expect(html).toContain('aria-valuenow="1"');
    expect(text).toContain("rate-limit.ts src/middleware +5 −1");
  });

  it("draws Sam's thread under line 39 and the draft under line 42", () => {
    // The shared DiffView highlights code, so a line's text is split across spans: compare places in
    // the markup with its tags taken out, the draft's box kept as a marker.
    const flat = withoutTags(html.replace(/<[^>]*placeholder="Add a comment on line 42"[^>]*>/, "[draft on line 42]").replace(/<!-- -->/g, "")).replace(/&#x27;/g, "'");
    const line39 = flat.indexOf("const retryAfter = Math.ceil(resetMs / 1000);");
    const thread = flat.indexOf("Should this round up? 0.4s would become 0.");
    const line40 = flat.indexOf("res.setHeader('Retry-After'");
    const draft = flat.indexOf("[draft on line 42]");
    const line43 = flat.indexOf("  };");
    expect(line39).toBeGreaterThan(0);
    expect(thread).toBeGreaterThan(line39);
    expect(line40).toBeGreaterThan(thread);
    expect(draft).toBeGreaterThan(line40);
    expect(line43).toBeGreaterThan(draft);
    expect(text).toContain("Otterflo for Alex · 4 min ago");
    expect(text).toContain("Sam Taylor 12 min ago");
    expect(html).toContain('placeholder="Reply"');
    expect(text).toContain("Resolve");
    expect(text).toContain("Shows as you on GitHub Cancel Comment");
  });

  it("fills the rail: checks with Fix with Otterflo, reviewers and the linked task", () => {
    expect(text).toContain("Checks 2 of 3 passed build Passed · 1m 12s test Passed · 2m 40s lint Failed · 2 errors Fix with Otterflo");
    expect(text).toContain("Reviewers ST Sam Taylor Commented DB Dana Brooks Waiting Request review");
    expect(text).toContain("Linked task ACME-142 In review Rate-limited calls should say when to retry");
  });

  it("leaves Fix with Otterflo out when there's no conversation to ask", () => {
    const viewer = { ...PAGE_G3.viewer, can: { ...PAGE_G3.viewer.can, fix: { allowed: false, actsAs: null, reason: "No conversation is linked." } } };
    const out = textOf(render(page("files"), seeded({ ...PAGE_G3, viewer, conversation: null })));
    expect(out).not.toContain("Fix with Otterflo");
    expect(out).not.toContain("Linked task");
  });
});

describe("G4: the Conversation tab", () => {
  const html = render(page("conversation"), seeded(PAGE_G4));
  const text = textOf(html);

  it("draws the description card with how it was written, Edit and Rewrite with AI", () => {
    expect(text).toContain("Otterflo wrote this from the run and the diff · 1 hr ago Edit Rewrite with AI");
    expect(text).toContain("Rate-limited calls now tell clients when to come back.");
  });

  it("draws the timeline as G4 does", () => {
    expect(text).toContain("Otterflo for Alex pushed 2 commits 8c41d2e 3f2a1c9 45 min ago");
    expect(text).toContain("Sam Taylor commented “Rounding looks right now. Thanks!” 20 min ago");
    expect(text).toContain("Checks passed build, test, lint 18 min ago");
    expect(text).toContain("Dana Brooks approved 5 min ago");
  });

  it("puts the merge box after the timeline, then the comment box", () => {
    expect(text).toContain("Ready to merge All checks passed build, test, lint 1 approval Dana Brooks No conflicts with main Up to date");
    expect(text).toContain("Close pull request Squash and merge");
    expect(html).toContain('aria-label="Merge methods"');
    expect(html.indexOf('aria-label="Merge"')).toBeGreaterThan(html.indexOf('aria-label="Timeline"'));
    expect(html.indexOf('aria-label="Add a comment"')).toBeGreaterThan(html.indexOf('aria-label="Merge"'));
    expect(text).toContain("Shows as you on GitHub Comment");
  });

  it("shows the merged page without Review changes", () => {
    const merged = textOf(render(page("conversation"), seeded({ ...PAGE_G4, state: "merged", merge: { ...PAGE_G4.merge, state: "merged", title: "", mergedBy: PAGE_G4.reviewers[1]!.person, mergedWith: "squash" } })));
    expect(merged).toContain("#318 Merged");
    expect(merged).not.toContain("Review changes");
    expect(merged).toContain("Merged by Dana Brooks · Squash and merge");
  });
});

describe("the Checks and Commits tabs", () => {
  it("lists every check with its summary, and the failed one's log and Fix with Otterflo", () => {
    const text = textOf(render(page("checks"), seeded(PAGE_G3)));
    expect(text).toContain("Checks on otterflo/ACME-142-retry-after 2 of 3 passed");
    expect(text).toContain("lint Required Failed · 2 errors Open in GitHub");
    expect(text).toContain(CHECKS_G3[2]!.summary!);
    expect(text).toContain("Fix with Otterflo Show the log");
  });

  it("lists the commits, newest last", () => {
    const text = textOf(render(page("commits"), seeded(PAGE_G4)));
    expect(text).toContain("2 commits");
    expect(text.indexOf("Return Retry-After on rate-limited responses Otterflo for Alex")).toBeLessThan(text.indexOf("Round Retry-After up and test it"));
    expect(text).toContain("8c41d2e");
  });
});

describe("live updates from github.pull.updated", () => {
  it("reads again only the parts named, marks them stale while hidden, and reads the viewer again on github.account.updated", () => {
    const client = seeded(PAGE_G4);
    render(page("conversation"), client);
    const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const updated = events.handlers.get("github.pull.updated")!;
    updated({ workspaceId: WHERE.workspaceId, mountId: WHERE.mountId, number: 318, parts: ["checks"] });
    expect(invalidate.mock.calls.map(([filters]) => [filters?.queryKey?.at(-1), filters?.refetchType])).toEqual([
      ["checks", "active"],
      ["page", "active"],
    ]);
    invalidate.mockClear();
    vi.stubGlobal("document", { visibilityState: "hidden" });
    updated({ workspaceId: WHERE.workspaceId, mountId: WHERE.mountId, number: 318, parts: ["threads"] });
    expect(invalidate.mock.calls.map(([filters]) => filters?.refetchType)).toEqual(["none", "none"]);
    invalidate.mockClear();
    updated({ workspaceId: WHERE.workspaceId, mountId: WHERE.mountId, number: 77, parts: ["threads"] });
    expect(invalidate).not.toHaveBeenCalled();
    events.handlers.get("github.account.updated")!({});
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([pullKeys.page(WHERE.workspaceId, WHERE.mountId, 318)]);
  });
});

describe("errors", () => {
  async function failed(error: ApiError, number: number): Promise<string> {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
    await client.prefetchQuery({ queryKey: pullKeys.page(WHERE.workspaceId, WHERE.mountId, number), queryFn: () => Promise.reject(error) });
    return textOf(render(page("conversation", null, { number }), client));
  }

  it("says the repo has no such pull request on a 404", async () => {
    expect(await failed(new ApiError("api", 404, "not_found", "Not found"), 999)).toBe("acme/api has no pull request #999.");
  });

  it("shows the API's words on a 503", async () => {
    const text = await failed(new ApiError("api", 503, "unavailable", "GitHub isn't connected for acme/api right now."), 318);
    expect(text).toBe("GitHub isn't connected for acme/api right now. Try again");
  });
});
