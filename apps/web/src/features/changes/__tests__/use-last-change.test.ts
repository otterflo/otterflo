import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { TreeNode } from "@/lib/tree/tree-state";
import { useLastChange, type LastChange } from "../use-last-change";

vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<object>()), useWorkspaceStorage: () => null }));

const active = { me: { user: { id: "u_alex", name: "Alex Morgan" } }, workspace: { id: "w1" } } as unknown as ActiveWorkspace;
const node = (more: Partial<TreeNode> = {}): TreeNode => ({
  id: "plan",
  parentId: "marketing",
  rootId: "marketing",
  kind: "file",
  name: "plan.md",
  path: "/Marketing/plan.md",
  version: 3,
  size: 40,
  updatedAt: "2026-12-26T15:00:00.000Z",
  updatedBy: { userId: "u_riley", name: "Riley Moore", agent: null },
  ...more,
});
const change: LastChange = { by: { userId: "u_riley", name: "Riley Moore", agent: null }, at: new Date().toISOString(), version: 3, before: 2, hunks: [{ start: 4, lines: 1, added: 1, removed: 1 }], sheet: null };

/** What a page has when it was read before: this version's change. */
function shown(file: TreeNode | undefined, options?: Parameters<typeof useLastChange>[1]) {
  const client = new QueryClient();
  client.setQueryData(["changes", "w1", "last", "plan", 3], change);
  let result: ReturnType<typeof useLastChange> = null;
  const Page = () => {
    result = useLastChange(file, options);
    return null;
  };
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: active }, createElement(Page))));
  return result as ReturnType<typeof useLastChange>;
}

describe("the bar's change in an open file", () => {
  it("has its lines and its words", () => {
    expect(shown(node())).toMatchObject({ hunks: change.hunks, version: 3, label: expect.stringMatching(/^Changed by Riley Moore at \d+:\d\d [AP]M$/) });
  });

  it("goes while there are words that aren't saved, and with a newer version until that is read", () => {
    expect(shown(node(), { isDraft: true })).toBeNull();
    expect(shown(node({ version: 4 }))).toBeNull();
  });

  it("stays when the reader only gave the file another name", () => {
    expect(shown(node({ name: "launch.md", updatedBy: { userId: "u_alex", name: "Alex Morgan", agent: null } }))).toMatchObject({ version: 3 });
  });

  it("is nothing without a file", () => {
    expect(shown(undefined)).toBeNull();
  });
});
