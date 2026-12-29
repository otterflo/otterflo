import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { teamsQuery } from "@/lib/api/queries";
import type { Team, WorkspaceRole } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { smallDom, type SmallElement } from "@/test/small-dom";
import { chosenTeam, useTeamFilter, type TeamFilter } from "../team-filter";
import { TeamFolders } from "../team-folders";

/* Team folders as a filter: what the address says, where each folder leads, and which one is on. */

const team = (id: string, name: string, extra: Partial<Team> = {}): Team =>
  ({ id, workspaceId: "ws", name, color: "indigo", icon: "people", customIcon: null, isGeneral: false, isMember: true, rootId: `root-${id}`, ...extra }) as Team;
// The API's order: General is not always first in it.
const TEAMS = [team("mkt", "Marketing", { icon: "megaphone" }), team("gen", "General", { isGeneral: true, icon: "home" }), team("dev", "Development", { icon: "code" })];

const activeAs = (role: WorkspaceRole) =>
  ({
    me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws" },
    workspace: { id: "ws", name: "Acme", slug: "acme", role },
  }) as unknown as ActiveWorkspace;

type Options = Parameters<typeof useTeamFilter>[0];
interface Drawn {
  filter: TeamFilter;
  rows: { name: string; href: string | null; current: string | null; box: SmallElement | null }[];
  menus: string[];
}

/** The boxes at an address of the app, with the page's own way to use the filter. */
async function boxesAt(path: string, { options, teams = TEAMS, role = "member", ...props }: { options?: Options; teams?: Team[] | null; role?: WorkspaceRole } & Omit<ComponentProps<typeof TeamFolders>, "filter"> = {}): Promise<Drawn> {
  const seen: { filter?: TeamFilter } = {};
  const client = new QueryClient();
  if (teams) client.setQueryData(teamsQuery("ws").queryKey, teams as never);
  const Page = (): ReactNode => {
    seen.filter = useTeamFilter(options);
    return createElement(TeamFolders, { ...props, filter: seen.filter });
  };
  const root = createRootRoute();
  const workspace = createRoute({ getParentRoute: () => root, path: "/w/$workspace" });
  const pages = ["/history", "/design", "/design/$design"].map((address) => createRoute({ getParentRoute: () => workspace, path: address, component: Page }));
  const router = createRouter({ routeTree: root.addChildren([workspace.addChildren(pages)]), history: createMemoryHistory({ initialEntries: [`/w/acme${path}`] }) });
  await router.load();
  const app = createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: activeAs(role) }, createElement(RouterProvider, { router })));
  const dom = smallDom(renderToStaticMarkup(app));
  return {
    filter: seen.filter!,
    rows: dom.querySelectorAll("[data-slot=row-control]").map((row) => ({
      name: row.textContent,
      href: row.getAttribute("href"),
      current: row.getAttribute("aria-current"),
      box: row.closest("[data-slot=team-box]"),
    })),
    menus: dom.querySelectorAll("[aria-haspopup=menu]").map((button) => button.getAttribute("aria-label") ?? ""),
  };
}

const onIn = (drawn: Drawn) => drawn.rows.filter((row) => row.current).map((row) => row.name);
const hrefs = (drawn: Drawn) => Object.fromEntries(drawn.rows.map((row) => [row.name, row.href]));

describe("which folder ?team= names", () => {
  it("is one of the person's own, or a word of the page's", () => {
    expect(chosenTeam("mkt", TEAMS)).toBe("mkt");
    expect(chosenTeam("none", TEAMS, ["none"])).toBe("none");
    expect(chosenTeam(undefined, TEAMS)).toBeNull();
    expect(chosenTeam("", TEAMS)).toBeNull();
    expect(chosenTeam(["mkt"], TEAMS)).toBeNull();
  });

  it("is none when the folder is gone or not theirs, once that is known", () => {
    expect(chosenTeam("gone", TEAMS)).toBeNull();
    expect(chosenTeam("none", TEAMS)).toBeNull();
    expect(chosenTeam("gone", undefined)).toBe("gone");
  });
});

describe("team folders as a filter", () => {
  it("lead to themselves on the page that is open, General first, with everything on until one is", async () => {
    const drawn = await boxesAt("/history", { all: "All folders" });
    expect(drawn.rows.map((row) => row.name)).toEqual(["All folders", "General", "Marketing", "Development"]);
    expect(hrefs(drawn)).toEqual({
      "All folders": "/w/acme/history",
      General: "/w/acme/history?team=gen",
      Marketing: "/w/acme/history?team=mkt",
      Development: "/w/acme/history?team=dev",
    });
    expect(onIn(drawn)).toEqual(["All folders"]);
    expect(drawn.filter).toMatchObject({ chosen: null, team: null });
  });

  it("mark the one that is on, whose second click shows everything again", async () => {
    const drawn = await boxesAt("/history?team=mkt", { all: "All folders" });
    expect(onIn(drawn)).toEqual(["Marketing"]);
    expect(hrefs(drawn)).toMatchObject({ "All folders": "/w/acme/history", Marketing: "/w/acme/history", General: "/w/acme/history?team=gen" });
    expect(drawn.filter.team?.name).toBe("Marketing");
  });

  it("keep the rest of the address", async () => {
    const drawn = await boxesAt("/history?who=agents&team=mkt&chat=c1");
    expect(hrefs(drawn)).toMatchObject({ Marketing: "/w/acme/history?who=agents&chat=c1", General: "/w/acme/history?who=agents&team=gen&chat=c1" });
  });

  it("have nothing on for a folder that isn't there", async () => {
    const drawn = await boxesAt("/history?team=gone", { all: "All folders" });
    expect(drawn.filter.chosen).toBeNull();
    expect(drawn.rows.find((row) => row.name === "Marketing")?.href).toBe("/w/acme/history?team=mkt");
    expect(drawn.rows.filter((row) => row.box && row.current)).toEqual([]);
  });

  it("know a page's own words, which no folder is on for", async () => {
    const drawn = await boxesAt("/history?team=private", { all: "All folders", options: { words: ["private"] } });
    expect(drawn.filter).toMatchObject({ chosen: "private", team: null });
    expect(onIn(drawn)).toEqual([]);
  });

  it("lead to a page of their own from anywhere in the section, and leave that place's address behind", async () => {
    const options: Options = { page: at.designs() };
    const open = await boxesAt("/design/hero-1a2b?tab=code&team=mkt", { options });
    // On a design, the folder that is on leads back to its designs instead of turning off.
    expect(hrefs(open)).toMatchObject({ Marketing: "/w/acme/design?team=mkt", General: "/w/acme/design?team=gen" });
    const wall = await boxesAt("/design?show=pcb&team=mkt", { options });
    expect(hrefs(wall)).toMatchObject({ Marketing: "/w/acme/design?show=pcb", General: "/w/acme/design?show=pcb&team=gen" });
  });
});

describe("whose folders they are", () => {
  // The API names every one of them to everybody.
  const teams = [team("mkt", "Marketing"), team("gen", "General", { isGeneral: true }), team("dev", "Development", { isMember: false })];

  it("a member's own, and no other can be on", async () => {
    const drawn = await boxesAt("/history?team=dev", { teams });
    expect(drawn.rows.map((row) => row.name)).toEqual(["General", "Marketing"]);
    expect(drawn.filter).toMatchObject({ chosen: null, team: null });
  });

  it("every one for an owner and an admin, who can open them all", async () => {
    for (const role of ["owner", "admin"] as const) {
      const drawn = await boxesAt("/history?team=dev", { teams, role });
      expect(drawn.rows.map((row) => row.name)).toEqual(["General", "Marketing", "Development"]);
      expect(drawn.filter.team?.name).toBe("Development");
    }
  });
});

describe("the boxes", () => {
  it("say how much is in them, and nothing for none", async () => {
    const drawn = await boxesAt("/history", { count: (each) => ({ mkt: 2, gen: 0 })[each.id] });
    expect(drawn.rows.map((row) => row.name)).toEqual(["General", "Marketing2", "Development"]);
  });

  it("each have a menu, named after its folder", async () => {
    expect((await boxesAt("/history")).menus).toEqual(["More for General", "More for Marketing", "More for Development"]);
  });

  it("open in place beside their link", async () => {
    const drawn = await boxesAt("/history", { open: new Set(["mkt"]), onToggle: () => {}, rows: (each) => createElement("p", null, `In ${each.name}`) });
    const boxes = drawn.rows.map((row) => row.box!);
    expect(boxes.map((box) => box.querySelector("[data-slot=row-chevron]")?.getAttribute("aria-label"))).toEqual(["Expand General", "Collapse Marketing", "Expand Development"]);
    expect(boxes.map((box) => box.querySelector("p")?.textContent ?? null)).toEqual([null, "In Marketing", null]);
  });

  it("have a chevron only where there is something to open, and can be some of the workspace's", async () => {
    const drawn = await boxesAt("/history", {
      folders: [TEAMS[2]!, TEAMS[0]!],
      open: new Set(["mkt", "dev"]),
      opens: (each) => each.id === "mkt",
      onToggle: () => {},
      rows: (each) => createElement("p", null, `In ${each.name}`),
    });
    const boxes = drawn.rows.map((row) => row.box!);
    expect(drawn.rows.map((row) => row.name)).toEqual(["Development", "Marketing"]);
    expect(boxes.map((box) => box.querySelector("[data-slot=row-chevron]")?.getAttribute("aria-label") ?? null)).toEqual([null, "Collapse Marketing"]);
    expect(boxes.map((box) => box.querySelector("p")?.textContent ?? null)).toEqual([null, "In Marketing"]);
  });

  it("are gray while they load, and say so when there are none", async () => {
    const loading = await boxesAt("/history?team=mkt", { teams: null });
    expect(loading.rows).toEqual([]);
    // The page may already ask for the folder's things.
    expect(loading.filter.chosen).toBe("mkt");
    expect((await boxesAt("/history", { teams: [] })).rows).toEqual([]);
  });
});
