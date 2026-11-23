import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StorageClient } from "@/lib/storage/client";
import type { Version } from "@/lib/storage/types";
import type { TreeNode } from "@/lib/tree/tree-state";
import { versionsQuery } from "../../content";
import { HistoryDrawer } from "../history-drawer";

const priya = { userId: "u_priya", name: "Priya Shah", agent: null };
const sam = { userId: "u_sam", name: "Sam Lee", agent: null };
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const version = (n: number, by: Version["createdBy"], minutesAgo: number): Version => ({
  nodeId: "f1",
  version: n,
  size: 10,
  contentHash: "a".repeat(64),
  createdAt: at(minutesAgo),
  createdBy: by,
});

function render(viewing: number | null, versions: Version[]) {
  const node = { id: "f1", name: "plan.md", kind: "file", version: versions[0]!.version } as TreeNode;
  const storage = {} as StorageClient;
  const client = new QueryClient();
  client.setQueryData(versionsQuery(storage, "ws_1", node.id, node.version ?? null).queryKey, versions);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(HistoryDrawer, {
        storage,
        workspaceId: "ws_1",
        node,
        viewing,
        rewinding: null,
        onView: () => {},
        onRewind: () => {},
        onClose: () => {},
      }),
    ),
  );
}

/** Each row's title and tabindex, in order. */
const rows = (html: string) =>
  [...html.matchAll(/<div role="option"[^>]*?tabindex="(-?\d)"[^>]*?title="([^"]+)"/g)].map((match) => [match[2], match[1]]);

describe("the history drawer", () => {
  // Priya made v3 and v1, Sam v2: three rows.
  const versions = [version(3, priya, 1), version(2, sam, 90), version(1, priya, 200)];

  it("is a listbox Tab reaches at the version in view, one row at a time", () => {
    const html = render(null, versions);
    expect(html).toContain('role="listbox"');
    expect(rows(html)).toEqual([
      ["Version 3", "0"],
      ["Version 2", "-1"],
      ["Version 1", "-1"],
    ]);
    expect(rows(render(2, versions))).toEqual([
      ["Version 3", "-1"],
      ["Version 2", "0"],
      ["Version 1", "-1"],
    ]);
  });

  it("lets Tab reach the newest row when the version in view sits inside a group", () => {
    // Priya's v3 and v2 group into one row (shown as v3); viewing v2 selects no row.
    const grouped = [version(3, priya, 1), version(2, priya, 2), version(1, sam, 200)];
    const html = render(2, grouped);
    expect(rows(html)).toEqual([
      ["Version 3", "0"],
      ["Version 1", "-1"],
    ]);
  });
});
