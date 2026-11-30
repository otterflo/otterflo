import { createMemoryHistory, createRootRoute, createRoute, createRouter, type AnyRoute } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { Add01Icon } from "@otterflo/ui/lib/icons";
import { activeActivityId, activityBarOrder, defineActivity, registryProblems, type ActivityDefinition } from "../activity";
// The app's own registry brings every screen with it: imported here, with the file, so loading it
// never counts against a test's time limit (it takes seconds when the machine is busy).
import { activities, commandSources } from "../registry";
import { activityRoutes } from "../routes";

function activity(id: string, path: string, extra: Partial<ActivityDefinition> = {}): ActivityDefinition {
  return defineActivity({
    id,
    label: id.charAt(0).toUpperCase() + id.slice(1),
    icon: Add01Icon,
    path,
    routes: (parent: AnyRoute) => [createRoute({ getParentRoute: () => parent, path })],
    ...extra,
  });
}

describe("activity bar order", () => {
  it("keeps registry order, with bottom items after the top ones", () => {
    const list = [
      activity("files", "/"),
      activity("settings", "/settings", { position: "bottom" }),
      activity("chats", "/chats"),
    ];
    const { top, bottom } = activityBarOrder(list);
    expect(top.map((item) => item.id)).toEqual(["files", "chats"]);
    expect(bottom.map((item) => item.id)).toEqual(["settings"]);
  });
});

describe("the open activity", () => {
  it("is the deepest match that names one", () => {
    expect(activeActivityId([{ staticData: {} }, { staticData: { activity: "files" } }, { staticData: {} }])).toBe("files");
    expect(activeActivityId([{ staticData: { activity: "outer" } }, { staticData: { activity: "inner" } }])).toBe("inner");
    expect(activeActivityId([{}, { staticData: {} }])).toBeNull();
  });
});

describe("registry checks", () => {
  it("passes for the app's own registry", () => {
    expect(registryProblems(activities)).toEqual([]);
    expect(activities.filter((item) => item.position === "bottom").map((item) => item.id)).toEqual(["settings"]);
    expect(new Set(commandSources.map((source) => source.id)).size).toBe(commandSources.length);
  });

  it("accepts a clean registry", () => {
    expect(registryProblems([activity("files", "/"), activity("chats", "/chats")])).toEqual([]);
  });

  it("names duplicate ids and paths, bad ids and relative paths", () => {
    const problems = registryProblems([
      activity("files", "/"),
      activity("files", "/files"),
      activity("chats", "/"),
      activity("Bad Id", "/bad"),
      activity("tasks", "tasks"),
    ]);
    expect(problems).toEqual([
      'Two activities use the id "files".',
      'Two activities use the path "/".',
      'Activity id "Bad Id" must be lower-case letters, digits and dashes.',
      'Activity "tasks" needs an absolute path.',
    ]);
  });
});

describe("activity routes", () => {
  async function routerAt(url: string, activities: ActivityDefinition[]) {
    const root = createRootRoute();
    const app = createRoute({ getParentRoute: () => root, id: "app" });
    const shell = createRoute({ getParentRoute: () => app, id: "shell" });
    const tree = activityRoutes(activities, { shell, page: app });
    const router = createRouter({
      routeTree: root.addChildren([app.addChildren([shell.addChildren(tree.shell), ...tree.page])]),
      history: createMemoryHistory({ initialEntries: [url] }),
    });
    await router.load();
    return router;
  }

  const list = [
    activity("files", "/"),
    activity("chats", "/chats"),
    activity("settings", "/settings", { position: "bottom", placement: "page" }),
  ];

  it("tags each activity's routes, so the shell knows which one is open", async () => {
    const router = await routerAt("/chats", list);
    expect(activeActivityId(router.state.matches)).toBe("chats");
    const files = await routerAt("/", list);
    expect(activeActivityId(files.state.matches)).toBe("files");
  });

  it("puts shell activities under the shell and page activities beside it", async () => {
    const chats = await routerAt("/chats", list);
    expect(chats.state.matches.map((match) => match.routeId)).toContain("/app/shell");
    const settings = await routerAt("/settings", list);
    const ids = settings.state.matches.map((match) => match.routeId);
    expect(ids).toContain("/app");
    expect(ids).not.toContain("/app/shell");
    expect(activeActivityId(settings.state.matches)).toBe("settings");
  });
});
