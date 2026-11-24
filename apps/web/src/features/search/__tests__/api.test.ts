import { describe, expect, it } from "vitest";
import { isSearchable, parseSearchPage, parseSearchResult, searchQueryString } from "../api";

const file = {
  kind: "file",
  title: "churn-report.md",
  path: "/Customer data/Reports/churn-report.md",
  nodeId: "4f0e2a77-0000-4000-8000-000000000001",
  taskId: null,
  chatId: null,
  messageId: null,
  commentId: null,
  teamId: "6f1c3d20-0000-4000-8000-000000000002",
  status: null,
  matchedIn: "content",
  snippet: [{ text: "…October " }, { text: "churn", hit: true }, { text: " rose to 4.2%…" }],
  updatedAt: "2026-11-19T12:00:00.000Z",
};

describe("search results from the API", () => {
  it("keeps a result's fields and its snippet parts as text", () => {
    expect(parseSearchResult(file)).toEqual({ ...file, snippet: [{ text: "…October " }, { text: "churn", hit: true }, { text: " rose to 4.2%…" }] });
  });

  it("marks only parts the API marked as hits, and drops parts that aren't text", () => {
    const result = parseSearchResult({ ...file, snippet: [{ text: "<b>x</b>", hit: "yes" }, { text: "" }, null, { text: "launch", hit: true }] });
    expect(result?.snippet).toEqual([{ text: "<b>x</b>" }, { text: "launch", hit: true }]);
  });

  it("leaves out results the app can't open: unknown kinds, chats without an id, files without a node", () => {
    expect(parseSearchResult({ ...file, kind: "person" })).toBeNull();
    expect(parseSearchResult({ ...file, nodeId: null })).toBeNull();
    expect(parseSearchResult({ kind: "chat", chatId: null, title: null, snippet: [] })).toBeNull();
    expect(parseSearchResult({ kind: "chat", chatId: "c1", title: null, snippet: [], matchedIn: "message", updatedAt: "2026-11-21T09:45:00Z" })).toMatchObject({
      kind: "chat",
      chatId: "c1",
      title: null,
      path: null,
    });
  });

  it("reads a page, with its cursor, and survives a body that isn't one", () => {
    expect(parseSearchPage({ results: [file, { kind: "nope" }], nextCursor: "abc" })).toEqual({ results: [parseSearchResult(file)], nextCursor: "abc" });
    expect(parseSearchPage(null)).toEqual({ results: [], nextCursor: null });
    expect(parseSearchPage({ results: "x", nextCursor: 3 })).toEqual({ results: [], nextCursor: null });
  });
});

describe("what can be searched", () => {
  it("needs a letter or a digit, in any script, and at most 200 characters", () => {
    expect(isSearchable("lau")).toBe(true);
    expect(isSearchable("MKT-12")).toBe(true);
    expect(isSearchable("数据")).toBe(true);
    expect(isSearchable("  ")).toBe(false);
    expect(isSearchable("!!! -- *")).toBe(false);
    expect(isSearchable("a".repeat(201))).toBe(false);
  });

  it("asks for one kind or several, one team, a page size and a cursor", () => {
    expect(searchQueryString({ q: " churn " })).toBe("q=churn");
    expect(searchQueryString({ q: "churn", kind: "task", team: "t1", limit: 6, cursor: "c" })).toBe("q=churn&kind=task&team=t1&limit=6&cursor=c");
    expect(searchQueryString({ q: "x", kind: ["file", "task"] })).toBe("q=x&kind=file%2Ctask");
    // All three kinds is the default: nothing to send.
    expect(searchQueryString({ q: "x", kind: ["file", "chat", "task"] })).toBe("q=x");
    expect(searchQueryString({ q: "x", limit: 500 })).toBe("q=x&limit=50");
  });
});
