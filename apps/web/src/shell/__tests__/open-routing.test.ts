import { createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { activeActivityId } from "../activity";
import { openingHref, openingOf, type ActivityId, type OpenItem } from "../open-item";
// The app's own activities and their routes: imported with the file, so loading them never counts
// against a test's time limit.
import { activities } from "../registry";
import { activityRoutes } from "../routes";

/*
 * Where things open, through the app's own routes: the address an item opens at from an activity
 * lands in the activity shell/open-item.ts says, and an address opens in the activity it names.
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
  ]),
);

const task: OpenItem = { kind: "task", id: "MKT-1", title: "Find leads", file: { id: "t1", name: "MKT-1 Find leads.md" } };
const design: OpenItem = { kind: "node", node: tree.nodes.get("p")! };

/** The app's routes under `/w/$workspace`, as router.tsx puts them, at an address. */
async function routerAt(url: string) {
  const root = createRootRoute();
  const workspace = createRoute({ getParentRoute: () => root, path: "/w/$workspace" });
  const shell = createRoute({ getParentRoute: () => workspace, id: "shell" });
  const routes = activityRoutes(activities, { shell, page: workspace });
  const router = createRouter({
    routeTree: root.addChildren([workspace.addChildren([shell.addChildren(routes.shell), ...routes.page])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  await router.load();
  return router;
}

/** Where an item lands when opened from an activity: the activity the router shows at its address, and the address. */
async function landsIn(from: ActivityId, item: OpenItem, chat: string | null = null): Promise<{ activity: string | null; path: string }> {
  const opening = openingOf(from, item, { tree, chat });
  const router = await routerAt(openingHref("acme", opening));
  return { activity: activeActivityId(router.state.matches), path: router.state.location.pathname };
}

describe("opening things, through the app's routes", () => {
  it("keeps a task chip in a chat inside Files in Files, on the task's page there", async () => {
    expect(await landsIn("files", task, CHAT)).toEqual({ activity: "files", path: "/w/acme/files/mkt-1-find-leads-t1" });
  });

  it("opens the same chip in Tasks from Chats", async () => {
    expect(await landsIn("chats", task, CHAT)).toEqual({ activity: "tasks", path: "/w/acme/tasks/MKT-1/find-leads" });
  });

  it("opens a design from Files in Files, its address staying there", async () => {
    expect(await landsIn("files", design)).toEqual({ activity: "files", path: "/w/acme/files/social-posts-p" });
  });

  it("opens a design from Search in Design, full width", async () => {
    expect(await landsIn("search", design)).toEqual({ activity: "design", path: "/w/acme/design/social-posts-p" });
  });

  it("opens an address in the activity it names", async () => {
    for (const [url, activity] of [
      ["/w/acme/files/social-posts-p", "files"],
      // A design's old preview address (2026-12-06): Files too.
      ["/w/acme/files/social-posts-p/preview", "files"],
      ["/w/acme/design/social-posts-p", "design"],
      ["/w/acme/tasks/MKT-1/find-leads", "tasks"],
      [`/w/acme?chat=${CHAT}`, "files"],
    ] as const) {
      const router = await routerAt(url);
      expect(activeActivityId(router.state.matches), url).toBe(activity);
      expect(router.state.location.pathname, url).toBe(url.split("?")[0]);
    }
  });
});
