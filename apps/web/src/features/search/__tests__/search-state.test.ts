import { describe, expect, it } from "vitest";
import type { SearchKind, SearchResult } from "../api";
import {
  addRecent,
  buildGroups,
  changedLabel,
  flattenGroups,
  folderLabel,
  groupKinds,
  highlight,
  mergePages,
  moveSelection,
  nextGroupStart,
  PER_GROUP,
  queryWords,
  resultKey,
  resultTarget,
  resultTitle,
  showsSnippet,
  validateSearchAddress,
} from "../search-state";

let next = 0;
function result(kind: SearchKind, overrides: Partial<SearchResult> = {}): SearchResult {
  next++;
  return {
    kind,
    title: `${kind} ${next}`,
    path: kind === "chat" ? null : `/Marketing/${kind}-${next}.md`,
    nodeId: kind === "chat" ? null : `node-${next}`,
    taskId: null,
    chatId: kind === "chat" ? `chat-${next}` : null,
    messageId: null,
    commentId: null,
    teamId: null,
    status: null,
    matchedIn: "content",
    snippet: [],
    updatedAt: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}
const many = (kind: SearchKind, count: number) => Array.from({ length: count }, () => result(kind));

describe("the search address", () => {
  it("keeps a query, a known kind and a team, and drops the rest", () => {
    expect(validateSearchAddress({ q: "churn", kind: "task", team: "t1" })).toEqual({ q: "churn", kind: "task", team: "t1" });
    expect(validateSearchAddress({ q: "   ", kind: "people", team: "" })).toEqual({ q: undefined, kind: undefined, team: undefined });
    expect(validateSearchAddress({ q: 3 })).toEqual({ q: undefined, kind: undefined, team: undefined });
    expect(validateSearchAddress({ q: "x".repeat(300) }).q).toHaveLength(200);
  });
});

describe("Everything's groups", () => {
  it("shows files, chats and tasks in that order, and leaves chats out for a team", () => {
    expect(groupKinds(null)).toEqual(["file", "chat", "task"]);
    expect(groupKinds("t1")).toEqual(["file", "task"]);
  });

  it("shows each kind's first few, offers Show all when there are more, and skips empty kinds", () => {
    const files = many("file", PER_GROUP + 1);
    const tasks = many("task", 2);
    const groups = buildGroups([
      { kind: "file", results: files, nextCursor: null },
      { kind: "chat", results: [], nextCursor: null },
      { kind: "task", results: tasks, nextCursor: null },
    ]);
    expect(groups.map((group) => [group.kind, group.results.length, group.more])).toEqual([
      ["file", PER_GROUP, true],
      ["task", 2, false],
    ]);
    // A next page means more, even when this one fits.
    expect(buildGroups([{ kind: "chat", results: many("chat", 2), nextCursor: "c" }])[0]!.more).toBe(true);
    // A kind still loading is left out until it answers.
    expect(buildGroups([null, { kind: "task", results: tasks, nextCursor: null }]).map((group) => group.kind)).toEqual(["task"]);
  });

  it("lists the rows in the order the keys move through them, with where each group starts", () => {
    const groups = buildGroups([
      { kind: "file", results: many("file", 3), nextCursor: null },
      { kind: "chat", results: many("chat", 2), nextCursor: null },
      { kind: "task", results: many("task", 1), nextCursor: null },
    ]);
    const { rows, groupStarts } = flattenGroups(groups);
    expect(rows.map((row) => row.kind)).toEqual(["file", "file", "file", "chat", "chat", "task"]);
    expect(groupStarts).toEqual([0, 3, 5]);
  });

  it("joins one kind's pages, keeping a thing that moved between pages once", () => {
    const [a, b, c] = many("file", 3);
    expect(mergePages([{ results: [a!, b!] }, { results: [b!, c!] }]).map(resultKey)).toEqual([a, b, c].map((item) => resultKey(item!)));
  });
});

describe("moving through the results", () => {
  it("moves one row with ↑ and ↓, stopping at the ends", () => {
    expect(moveSelection(0, 1, 3)).toBe(1);
    expect(moveSelection(2, 1, 3)).toBe(2);
    expect(moveSelection(0, -1, 3)).toBe(0);
    expect(moveSelection(-1, 1, 3)).toBe(0);
    expect(moveSelection(-1, -1, 3)).toBe(2);
    expect(moveSelection(1, 1, 0)).toBe(-1);
  });

  it("jumps to the next group with Tab and back with ⇧Tab, round the ends", () => {
    const starts = [0, 3, 5];
    expect(nextGroupStart(0, starts, 6)).toBe(3);
    expect(nextGroupStart(4, starts, 6)).toBe(5);
    expect(nextGroupStart(5, starts, 6)).toBe(0);
    expect(nextGroupStart(4, starts, 6, true)).toBe(0);
    expect(nextGroupStart(0, starts, 6, true)).toBe(5);
    expect(nextGroupStart(-1, starts, 6)).toBe(3);
    expect(nextGroupStart(0, [], 0)).toBe(-1);
  });
});

describe("how results read", () => {
  it("reads the query's words as the API does: letters and digits, lower case, once each", () => {
    expect(queryWords('Plan.md "spring LAUNCH" plan')).toEqual(["plan", "md", "spring", "launch"]);
    expect(queryWords("!!!")).toEqual([]);
  });

  it("marks the words of a title that start with a query word", () => {
    expect(highlight("churn-report.md", ["churn"])).toEqual([{ text: "churn", hit: true }, { text: "-report.md" }]);
    expect(highlight("Spring launch plan", ["lau"])).toEqual([{ text: "Spring " }, { text: "launch", hit: true }, { text: " plan" }]);
    expect(highlight("Backfill Churn scores", ["churn", "scores"])).toEqual([{ text: "Backfill " }, { text: "Churn", hit: true }, { text: " " }, { text: "scores", hit: true }]);
    // A word inside another word isn't a hit: words match from their start.
    expect(highlight("unchurned", ["churn"])).toEqual([{ text: "unchurned" }]);
    expect(highlight("plan", [])).toEqual([{ text: "plan" }]);
    expect(highlight("", ["x"])).toEqual([]);
  });

  it("names where a file sits, its title, and when the snippet adds something", () => {
    expect(folderLabel("/Customer data/Reports/churn-report.md")).toBe("Customer data / Reports");
    expect(folderLabel("/Marketing/plan.md")).toBe("Marketing");
    expect(folderLabel(null)).toBe("");
    expect(resultTitle(result("chat", { title: null }))).toBe("New chat");
    expect(resultTitle(result("file", { title: null, path: "/Sales/deck.pdf" }))).toBe("deck.pdf");
    // Pages without ".md", a project.md as its project (W74).
    expect(resultTitle(result("file", { title: "plan.md", path: "/Marketing/plan.md" }))).toBe("plan");
    expect(resultTitle(result("file", { title: null, path: "/Marketing/notes.MD" }))).toBe("notes");
    expect(resultTitle(result("file", { title: "project.md", path: "/Marketing/Spring launch/project.md" }))).toBe("Spring launch");
    expect(showsSnippet(result("file", { matchedIn: "name", snippet: [{ text: "plan.md", hit: true }] }))).toBe(false);
    expect(showsSnippet(result("file", { matchedIn: "content", snippet: [{ text: "…plan", hit: true }] }))).toBe(true);
    expect(showsSnippet(result("file", { matchedIn: "content", snippet: [] }))).toBe(false);
  });

  it("says when a result changed: the time today, the day this year, the day and year before", () => {
    const now = new Date(2026, 10, 23, 15, 0);
    expect(changedLabel(new Date(2026, 10, 23, 9, 45).toISOString(), now)).toBe("9:45 AM");
    expect(changedLabel(new Date(2026, 10, 19, 9, 45).toISOString(), now)).toBe("Nov 19");
    expect(changedLabel(new Date(2025, 10, 19, 9, 45).toISOString(), now)).toBe("Nov 19, 2025");
    expect(changedLabel("not a date", now)).toBe("");
  });

  it("opens a task with an ID on its page, a task file without one as a file, and a chat in Chats", () => {
    expect(resultTarget(result("task", { taskId: "MKT-12", nodeId: "n1" }))).toEqual({ to: "task", taskId: "MKT-12" });
    expect(resultTarget(result("task", { taskId: null, nodeId: "n1" }))).toEqual({ to: "file", nodeId: "n1" });
    expect(resultTarget(result("file", { nodeId: "n2" }))).toEqual({ to: "file", nodeId: "n2" });
    expect(resultTarget(result("chat", { chatId: "c1" }))).toEqual({ to: "chat", chatId: "c1" });
    expect(resultTarget(result("chat", { chatId: null }))).toBeNull();
  });
});

describe("recent searches", () => {
  it("puts the newest first, once, whatever its letter case, and keeps a few", () => {
    expect(addRecent(["pricing FAQ", "Ferro & Sons renewal"], "churn")).toEqual(["churn", "pricing FAQ", "Ferro & Sons renewal"]);
    expect(addRecent(["churn", "pricing FAQ"], "  Pricing faq ")).toEqual(["Pricing faq", "churn"]);
    expect(addRecent(["a", "b", "c", "d", "e"], "f")).toEqual(["f", "a", "b", "c", "d"]);
    expect(addRecent(["a"], "   ")).toEqual(["a"]);
  });
});
