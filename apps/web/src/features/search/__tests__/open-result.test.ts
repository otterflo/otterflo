import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { openingHref, openingOf } from "@/shell/open-item";
import { fullTree, node } from "@/test/fixtures";
import type { SearchResult } from "../api";
import { resultItem } from "../open-result";

/*
 * Search results open where shell/open-item.ts says from Search: each in its own activity, so a
 * design full width in Design, a task in Tasks, a chat in Chats and a file in Files.
 */

const CHAT = "5e6f7a8b-3333-4444-8555-666677778888";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "tf", name: "tasks", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "t1", name: "MKT-1 Find leads.md", parentId: "tf", rootId: "m" }),
    node({ id: "p", name: "Social posts", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "pm", name: "design.json", parentId: "p", rootId: "m" }),
    node({ id: "pa1", name: "instagram-post.html", parentId: "p", rootId: "m" }),
    node({ id: "brief", name: "brief.md", parentId: "m", rootId: "m" }),
  ]),
);

const result = (partial: Partial<SearchResult> & Pick<SearchResult, "kind">): SearchResult => ({
  title: null,
  path: null,
  nodeId: null,
  taskId: null,
  chatId: null,
  messageId: null,
  commentId: null,
  teamId: null,
  status: null,
  matchedIn: "content",
  snippet: [],
  updatedAt: "2026-12-06T10:00:00.000Z",
  ...partial,
});

/** Where a result opens from Search: its activity and its address. */
function fromSearch(found: SearchResult): [string, string] | null {
  const item = resultItem(found, tree);
  if (!item) return null;
  const opening = openingOf("search", item, { tree });
  return [opening.activity, openingHref("acme", opening)];
}

describe("opening a search result", () => {
  it("opens a design, or a match inside one, full width in Design", () => {
    expect(fromSearch(result({ kind: "file", title: "Social posts", path: "/Marketing/Social posts", nodeId: "p" }))).toEqual(["design", "/w/acme/design/social-posts-p"]);
    expect(fromSearch(result({ kind: "file", title: "instagram-post.html", path: "/Marketing/Social posts/instagram-post.html", nodeId: "pa1" }))).toEqual([
      "design",
      "/w/acme/design/social-posts-p",
    ]);
  });

  it("opens a task in Tasks, a chat in Chats, a file in Files", () => {
    const task = result({ kind: "task", title: "Find leads", path: "/Marketing/tasks/MKT-1 Find leads.md", nodeId: "t1", taskId: "MKT-1" });
    expect(fromSearch(task)).toEqual(["tasks", "/w/acme/tasks/MKT-1/find-leads"]);
    expect(fromSearch(result({ kind: "chat", title: "Q4 renewals", chatId: CHAT }))).toEqual(["chats", "/w/acme/chats/q4-renewals-5e6f7a8b333344448555666677778888"]);
    expect(fromSearch(result({ kind: "file", title: "brief.md", path: "/Marketing/brief.md", nodeId: "brief" }))).toEqual(["files", "/w/acme/files/brief-brief"]);
    // A task file without an ID opens as the file it is.
    expect(fromSearch(result({ kind: "task", title: "Untitled", path: "/Marketing/tasks/MKT-1 Find leads.md", nodeId: "t1" }))).toEqual(["files", "/w/acme/files/mkt-1-find-leads-t1"]);
  });

  it("gives a task result its file, so the same result would open its task page in Files", () => {
    const item = resultItem(result({ kind: "task", title: "Find leads", path: "/Marketing/tasks/MKT-1 Find leads.md", nodeId: "t1", taskId: "MKT-1" }), tree)!;
    expect(openingHref("acme", openingOf("files", item, { tree }))).toBe("/w/acme/files/mkt-1-find-leads-t1");
  });

  it("opens nothing for a result with nothing to open", () => {
    expect(resultItem(result({ kind: "chat" }), tree)).toBeNull();
    expect(resultItem(result({ kind: "file" }), tree)).toBeNull();
  });
});
