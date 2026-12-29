import { createMemoryHistory, createRootRoute, createRoute, createRouter, type AnyRoute } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { Add01Icon } from "@otterflo/ui/lib/icons";
import { ACTIVITIES } from "@/features/live/presence-model";
import { activeActivityId, defineActivity, registryProblems, type ActivityDefinition } from "../activity";
import { HelpDialogs } from "../help-menu";
import { markedInMenu, MENU_APPS } from "../menu";
// The app's own registry brings every screen with it: imported here, with the file, so loading it
// never counts against a test's time limit (it takes seconds when the machine is busy).
import { activities, commandSources, menu, slots } from "../registry";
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

describe("the left menu's order", () => {
  it("never changes: people find a section where it was", () => {
    expect(menu.top.map((item) => item.label)).toEqual(["Home", "Inbox", "Chats", "Tasks", "Designs", "Code", "Apps"]);
    expect(menu.bottom.map((item) => item.label)).toEqual(["Routines", "History", "Plugins"]);
  });

  it("has every section but Settings, which is in the workspace menu and under ⌘,", () => {
    const inMenu = [...menu.top, ...menu.bottom].map((item) => item.id);
    expect(activities.map((item) => item.id)).toEqual([...inMenu, "settings"]);
  });

  it("lets a person take Tasks, Designs and Code out of it, all of them in its top group", () => {
    expect(menu.top.filter((item) => (MENU_APPS as readonly string[]).includes(item.id)).map((item) => item.label)).toEqual(["Tasks", "Designs", "Code"]);
    // Where Apps is, which then stands for them.
    expect(menu.top.map((item) => item.id)).toContain(markedInMenu("tasks", MENU_APPS));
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
    expect(new Set(commandSources.map((source) => source.id)).size).toBe(commandSources.length);
  });

  it("has what help opens once, on every page", () => {
    expect(slots.overlays.filter((overlay) => overlay === HelpDialogs)).toHaveLength(1);
  });

  it("has a name for each section where the app says who is where, and a page a follow can open", () => {
    for (const activity of activities) {
      expect(ACTIVITIES[activity.id], activity.id).toEqual({ label: activity.label, path: activity.id === "settings" ? null : activity.path });
    }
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
    const router = createRouter({
      routeTree: root.addChildren([app.addChildren([shell.addChildren(activityRoutes(activities, shell))])]),
      history: createMemoryHistory({ initialEntries: [url] }),
    });
    await router.load();
    return router;
  }

  const list = [activity("files", "/"), activity("chats", "/chats"), activity("settings", "/settings")];

  it("tags each activity's routes, so the shell knows which one is open", async () => {
    const router = await routerAt("/chats", list);
    expect(activeActivityId(router.state.matches)).toBe("chats");
    const files = await routerAt("/", list);
    expect(activeActivityId(files.state.matches)).toBe("files");
  });

  it("puts every one of them in the shell, beside the left menu: Settings too, which isn't in it", async () => {
    for (const url of ["/chats", "/settings"]) {
      const router = await routerAt(url, list);
      expect(router.state.matches.map((match) => match.routeId), url).toContain("/app/shell");
      expect(activeActivityId(router.state.matches)).toBe(url.slice(1));
    }
  });
});
