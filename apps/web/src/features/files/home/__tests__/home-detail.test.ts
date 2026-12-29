import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { ActiveRunEntry } from "@/features/runs/api";
import { runningQuery } from "@/features/runs/api";
import { membersQuery } from "@/lib/api/queries";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { homeQuery, type HomeWithRepos } from "../home-query";

/*
 * Home as the app has it: which of its sections a person gets with More detail on and off. What the
 * sections draw is in home-page.test.ts and working-now.test.ts.
 */

const app = vi.hoisted(() => ({ view: "simple" as "simple" | "detailed", tree: null as unknown, visits: [] as string[] }));
vi.mock("@/lib/theme/view", async (original) => ({ ...(await original<typeof import("@/lib/theme/view")>()), useView: () => app.view }));
vi.mock("@/lib/storage/workspace-storage", async (original) => ({ ...(await original<typeof import("@/lib/storage/workspace-storage")>()), useTreeState: () => app.tree, useWorkspaceStorage: () => null, useTreeSyncStatus: () => ({ status: "synced", pending: 0 }) }));
vi.mock("@/features/home/home-box", () => ({ HomeBox: () => createElement("div", { "data-box": "" }) }));
vi.mock("../use-asked", () => ({ useAsked: () => 0, useOpenedAgain: () => 0 }));
vi.mock("../use-home-links", () => ({ useHomeLinks: () => () => ({ href: "#", onClick: () => undefined }) }));
vi.mock("../use-home-seen", () => ({ useHomeSeen: (workspaceId: string) => (app.visits.push(workspaceId), () => undefined) }));
vi.mock("../working-now", () => ({ WorkingNow: ({ failed }: { failed: boolean }) => createElement("div", { id: "working", "data-failed": failed }) }));
vi.mock("../jump-back-in", () => ({ JumpBackIn: () => createElement("div", { id: "jump" }) }));
vi.mock("../changed-section", () => ({ ChangedSection: ({ rows }: { rows: unknown[] | null }) => createElement("div", { id: "changed" }, rows === null ? "loading" : `${rows.length} rows`) }));

const { emptyTree, loadTree } = await import("@/lib/tree/tree-state");
const { FilesHome } = await import("../home-page");

const by = { userId: "u-blake", name: "Blake Parker", agent: null };
app.tree = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    { id: "r-general", parentId: null, rootId: "r-general", kind: "folder", name: "General", path: "", updatedAt: "2026-12-26T09:00:00.000Z", updatedBy: by },
    { id: "n-plan", parentId: "r-general", rootId: "r-general", kind: "file", name: "plan.md", path: "", version: 1, size: 10, mediaType: "text/markdown", updatedAt: "2026-12-26T09:00:00.000Z", updatedBy: by },
  ],
});
const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "u-blake", name: "Blake Parker", email: "blake@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-acme" },
  workspace: { id: "ws-acme", name: "Acme", slug: "acme", role: "member" },
};
/** They have been here before. */
const HOME: HomeWithRepos = { since: "2026-12-25T18:10:00.000Z", suggestions: [], changes: [], runs: [], comments: [], repoChanges: [], more: false };

function render(view: "simple" | "detailed", known: { running: ActiveRunEntry[] | null; home: HomeWithRepos | null } = { running: [], home: HOME }): string {
  app.view = view;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(membersQuery("ws-acme").queryKey, []);
  if (known.running) client.setQueryData(runningQuery("ws-acme").queryKey, known.running);
  if (known.home) client.setQueryData(homeQuery("ws-acme").queryKey, known.home);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(FilesHome))));
}

describe("Home with More detail", () => {
  it("has Working now only when More detail is on", () => {
    expect(render("simple")).not.toContain('id="working"');
    const detailed = render("detailed");
    expect(detailed.indexOf("data-box")).toBeLessThan(detailed.indexOf('id="working"'));
    expect(detailed.indexOf('id="working"')).toBeLessThan(detailed.indexOf('id="jump"'));
  });

  it("changes nothing else", () => {
    expect(render("detailed").replace(/<div id="working"[^>]*><\/div>/, "")).toBe(render("simple"));
  });

  it("holds the page's lists back only with More detail on, while the agents at work aren't known", () => {
    const unknown = { running: null, home: HOME };
    expect(render("simple", unknown)).toContain('id="changed"');
    expect(render("detailed", unknown)).not.toContain('id="changed"');
  });

  it("shows places for what isn't read yet", () => {
    expect(render("simple", { running: [], home: null })).toContain('<div id="changed">loading</div>');
    expect(render("simple")).toContain('<div id="changed">0 rows</div>');
  });

  it("records the visit to the workspace it shows, once", () => {
    app.visits.length = 0;
    render("simple");
    expect(app.visits).toEqual(["ws-acme"]);
  });
});
