import { createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { at, type SettingsPage } from "@/lib/links";
import { activityRoutes } from "@/shell/routes";
import { settingsActivity } from "../activity";
import { settingsEntry, settingsFor, settingsPath, type SettingsViewer } from "../settings-nav";

const member: SettingsViewer = { manages: false, serverAdmin: false, server: "hosted", machines: false, computer: null };
const list = (viewer: Partial<SettingsViewer> = {}) =>
  Object.fromEntries(settingsFor({ ...member, ...viewer }).map((group) => [group.label, group.entries.map((entry) => entry.label)]));

describe("who sees which page of Settings", () => {
  it("is a member's list on Otterflo's own server, in a browser", () => {
    expect(list()).toEqual({
      You: ["Account", "Look", "Connected accounts", "Where runs go"],
      Workspace: ["General", "Members", "Team Folders"],
      Access: ["API keys and agents", "Plugins", "Secrets", "Models", "Agent rules", "Agent instructions", "Memory", "Skills"],
      Spend: ["Usage", "Budgets", "Billing"],
    });
  });

  it("adds Runners for owners and admins, and nothing else", () => {
    expect(list({ manages: true }).Access).toEqual(["API keys and agents", "Plugins", "Secrets", "Models", "Runners", "Agent rules", "Agent instructions", "Memory", "Skills"]);
    expect({ ...list({ manages: true }), Access: [] }).toEqual({ ...list(), Access: [] });
  });

  it("adds the scoreboard for the server's admins, whatever they are in the workspace", () => {
    expect(list({ serverAdmin: true }).Server).toEqual(["Scoreboard"]);
  });

  it("has Otterflo Cloud on somebody's own server and Billing on Otterflo's, and neither until the server has said which it is", () => {
    const own = list({ server: "self_hosted" });
    expect(own.Server).toEqual(["Otterflo Cloud"]);
    expect(own.Spend).toEqual(["Usage", "Budgets"]);
    const unknown = list({ server: null });
    expect(unknown.Server).toBeUndefined();
    expect(unknown.Spend).toEqual(["Usage", "Budgets"]);
  });

  it("has This computer in the Otterflo app only, with Drives or Folders as the computer has them", () => {
    expect(list()["This computer"]).toBeUndefined();
    expect(list({ computer: "drives" })["This computer"]).toEqual(["Overview", "Drives", "Claude Code"]);
    expect(list({ computer: "folders" })["This computer"]).toEqual(["Overview", "Folders", "Claude Code"]);
  });

  it("has a cloud machine where the server gives one", () => {
    expect(list({ machines: true }).You).toEqual(["Account", "Look", "Connected accounts", "Where runs go", "Cloud machine"]);
  });
});

describe("the open page", () => {
  const groups = settingsFor({ ...member, manages: true, server: "self_hosted", computer: "folders" });
  const open = (path: string) => settingsEntry(path, groups)?.label ?? null;

  it("is read from the address of any workspace", () => {
    expect(settingsPath("/w/acme/settings/members")).toBe("members");
    expect(settingsPath("/w/acme/settings/runners/build-server-4f0e/")).toBe("runners/build-server-4f0e");
    expect(settingsPath("/w/acme/settings")).toBe("");
    expect(settingsPath("/w/settings/tasks")).toBe("");
    expect(settingsPath("/w/acme/files/settings/members")).toBe("");
  });

  it("is the one the address names, or the one a page under it belongs to", () => {
    expect(open("members")).toBe("Members");
    expect(open("runners/new")).toBe("Runners");
    expect(open("runners/build-server-4f0e")).toBe("Runners");
    expect(open("otterflo-cloud/storage")).toBe("Otterflo Cloud");
    expect(open("this-mac")).toBe("Overview");
    expect(open("this-mac/drives/acme")).toBe("Folders");
    expect(open("this-mac/claude-code")).toBe("Claude Code");
  });

  it("has its name too for somebody who typed the address of a page they don't see", () => {
    const mine = settingsFor(member);
    expect(settingsEntry("runners", mine)?.label).toBe("Runners");
    expect(settingsEntry("scoreboard", mine)?.label).toBe("Scoreboard");
  });

  it("is none of them for an address that isn't there", () => {
    expect(open("")).toBeNull();
    expect(open("nothing-here")).toBeNull();
    expect(open("membersonly")).toBeNull();
  });
});

describe("the pages' addresses", () => {
  const root = createRootRoute();
  const workspace = createRoute({ getParentRoute: () => root, path: "/w/$workspace" });
  const shell = createRoute({ getParentRoute: () => workspace, id: "shell" });
  const routeTree = root.addChildren([workspace.addChildren([shell.addChildren(activityRoutes([settingsActivity], shell))])]);
  const routerAt = (path: string) => createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [`/w/acme${path}`] }) });
  /** The route an address of Acme belongs to, from `/settings/` on. */
  const routeOf = (path: string) => routerAt(path).matchRoutes(`/w/acme${path}`).at(-1)!.routeId.split("settings/").at(-1);

  it("each lead to a page of its own, for everybody's list together", () => {
    const viewer: SettingsViewer = { manages: true, serverAdmin: true, server: "hosted", machines: true, computer: "drives" };
    const pages = [viewer, { ...viewer, server: "self_hosted" as const }].flatMap(settingsFor).flatMap((group) => group.entries.map((entry) => entry.page));
    expect(new Set(pages).size).toBe(25);
    for (const page of pages) {
      expect(at.settings(page).to).toBe(`/w/$workspace/settings/${page}`);
      expect(routeOf(`/settings/${page}`)).toBe(page);
    }
  });

  it("still have the pages under them", () => {
    expect(routeOf("/settings/runners/new")).toBe("runners/new");
    expect(routeOf("/settings/runners/build-server-4f0e")).toBe("runners/$runner");
    expect(routeOf("/settings/otterflo-cloud/storage")).toBe("otterflo-cloud/storage");
    expect(routeOf("/settings/this-mac/drives/acme")).toBe("this-mac/drives/$drive");
  });

  it("lead on from Settings alone, and from the pages of Plugins that moved, with their query", async () => {
    const leadsTo = async (path: string) => {
      const router = routerAt(path);
      const last = router.matchRoutes(router.latestLocation).at(-1)!;
      const route = router.routesById[last.routeId as keyof typeof router.routesById] as unknown as { options: { beforeLoad?: (context: object) => unknown } };
      try {
        await route.options.beforeLoad?.({ params: last.params, search: router.latestLocation.search });
        return null;
      } catch (redirect) {
        const { href } = router.buildLocation((redirect as { options: object }).options as never);
        return href;
      }
    };
    expect(await leadsTo("/settings")).toBe("/w/acme/settings/account");
    expect(await leadsTo("/settings/plugins")).toBeNull();
    expect(await leadsTo("/settings/plugins?github=installed")).toBe("/w/acme/plugins/github?github=installed");
    expect(await leadsTo("/settings/plugins/postgres")).toBe("/w/acme/plugins/postgres/new");
    expect(await leadsTo("/settings/plugins/github")).toBe("/w/acme/plugins/github");
    expect(await leadsTo("/settings/plugins/accounts/analytics-4f0e")).toBe("/w/acme/plugins/accounts/analytics-4f0e");
    // The Otterflo app's own pages, in a browser.
    expect(await leadsTo("/settings/this-mac/drives")).toBe("/w/acme/settings/account");
  });
});
