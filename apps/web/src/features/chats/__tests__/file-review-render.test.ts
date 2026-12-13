import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { Version } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import type { ReviewFile } from "@/features/runs/to-review";
import { taskKeys } from "@/features/tasks/queries";
import { fullTree, node } from "@/test/fixtures";
import { FileReviewCardView, ViewChangesLink, waitingOfRun } from "../file-review";
import { type ChatItems, ChatItemsContext } from "../item-cards/item-context";
import { reviewRows } from "../review-rows";

/*
 * The review card and View changes, as they render (server-side, no browser): each row's second
 * line from the versions in the cache, a task as its task, a design as the design, today's line
 * while the versions aren't in, and View changes only while something waits.
 */

const WS = "ws-1";
const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WS },
  workspace: { id: WS, name: "Acme", slug: "acme", role: "member" },
};
const OTTERFLO = { id: "otterflo", name: "Otterflo" };

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "hc", name: "Hearth & Co.", kind: "folder", path: "/Hearth & Co." }),
    node({ id: "drop", name: "Holiday drop", kind: "folder", parentId: "hc", rootId: "hc", path: "/Hearth & Co./Holiday drop" }),
    node({ id: "brief", name: "Launch brief.md", parentId: "drop", rootId: "hc", path: "/Hearth & Co./Holiday drop/Launch brief.md" }),
    node({ id: "notes", name: "Notes.md", parentId: "drop", rootId: "hc", path: "/Hearth & Co./Holiday drop/Notes.md" }),
    node({ id: "tasks", name: "Tasks", kind: "folder", parentId: "hc", rootId: "hc", path: "/Hearth & Co./Tasks" }),
    node({ id: "task", name: "HC-32 Shipping cutoff.md", parentId: "tasks", rootId: "hc", path: "/Hearth & Co./Tasks/HC-32 Shipping cutoff.md" }),
  ]),
);

const waiting = (nodeId: string, version: number, runId = "run-1"): ReviewFile => {
  const found = tree.nodes.get(nodeId)!;
  return { nodeId, node: found, name: found.name, path: found.path, version, reviewed: null, agent: OTTERFLO, runId, device: null, updatedAt: found.updatedAt };
};

const version = (nodeId: string, number: number, agent: boolean): Version => ({
  nodeId,
  version: number,
  size: 200,
  contentHash: "a".repeat(64),
  createdAt: "2026-12-03T10:00:00.000Z",
  createdBy: { userId: ALEX.userId, name: ALEX.name, agent: agent ? OTTERFLO : null },
});

function client(): QueryClient {
  const made = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  made.setQueryData(["files", WS, "brief", "versions", 3], [version("brief", 3, true), version("brief", 2, false)]);
  made.setQueryData(["files", WS, "brief", "text", 2], { text: "# Launch brief\n\n## Shipping deadline\n\nOrder by December 19.\n" });
  made.setQueryData(["files", WS, "brief", "text", 3], { text: "# Launch brief\n\n## Shipping deadline\n\nOrder by December 17.\n" });
  made.setQueryData(["files", WS, "task", "versions", 1], [version("task", 1, true)]);
  made.setQueryData(taskKeys.detail(WS, "HC-32"), { id: "HC-32", title: "Shipping cutoff", status: "todo" });
  return made;
}

const render = (element: ReactElement, items?: Partial<ChatItems>) =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: client() },
      createElement(
        ActiveWorkspaceContext,
        { value: ACTIVE },
        createElement(ChatItemsContext, { value: { workspaceId: WS, place: { origin: "https://app.acme.example", slug: "acme" }, chatId: null, open: () => undefined, tree, ...items } }, element),
      ),
    ),
  );

const card = (files: ReviewFile[]) => render(createElement(FileReviewCardView, { files, tree, onOpen: () => undefined, onKeep: () => undefined, onRewind: () => undefined }));

describe("the review card", () => {
  it("says what changed, from the versions it read", () => {
    const html = card([waiting("brief", 3)]);
    expect(html).toContain("Launch brief.md");
    expect(html).toContain("1 change · Shipping deadline");
  });

  it("shows a task the run made as the task: its status, its title and its key", () => {
    const html = card([waiting("task", 1)]);
    expect(html).toContain('data-review-row="task"');
    expect(html).toContain('data-status="todo"');
    expect(html).toContain(">Shipping cutoff<");
    expect(html).toContain("New task · HC-32");
    expect(html).toContain('aria-label="Keep Shipping cutoff"');
  });

  it("says who changed a file and where until its versions are in", () => {
    expect(card([waiting("notes", 4)])).toContain("Changed by Otterflo · Hearth &amp; Co. / Holiday drop");
  });
});

describe("View changes", () => {
  const BRIEF = "/Hearth & Co./Holiday drop/Launch brief.md";

  it("shows only while something the run changed waits", () => {
    const files = [waiting("brief", 3), waiting("notes", 2, "run-2")];
    expect(waitingOfRun(files, "run-1", [BRIEF]).map((file) => file.nodeId)).toEqual(["brief"]);
    // Another run's file, or one this run no longer names: not this run's to show.
    expect(waitingOfRun(files, "run-2", [BRIEF])).toEqual([]);
    expect(waitingOfRun(files, "run-1", ["/Hearth & Co./Holiday drop/Notes.md"])).toEqual([]);
  });

  it("is a link to the first row, a small tinted button with its icon", () => {
    const [row] = reviewRows([waiting("brief", 3)], tree);
    const html = render(createElement(ViewChangesLink, { row: row!, href: "/w/acme/files/launch-brief-brief", onOpen: () => undefined }));
    expect(html).toContain('href="/w/acme/files/launch-brief-brief"');
    expect(html).toContain('title="Open Launch brief.md with its changes"');
    expect(html).toContain("bg-tint");
    expect(html).toContain('data-icon="inline-start"');
    expect(html).toContain("View changes</a>");
  });
});
