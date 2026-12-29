import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyTree } from "@/lib/tree/tree-state";
import { node } from "@/test/fixtures";
import { smallDom } from "@/test/small-dom";
import type { DesignEntry } from "../list";
import { DesignTile, type TileProps } from "../tile";

/* A design on the wall: what it says, where it leads, and what is there to press. */

const DESIGN = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const entry: DesignEntry = {
  node: { ...node({ id: DESIGN, name: "Invite screen", kind: "folder", parentId: "m", rootId: "m" }) } as DesignEntry["node"],
  stem: "Invite screen",
  folderPath: "/Development",
  updatedAt: "2026-12-26T15:04:00Z",
  updatedBy: { userId: "u-sam", name: "Sam Taylor", agent: null, runId: null },
};
const nothing = () => {};

async function tile(props: Partial<TileProps> = {}) {
  const all: TileProps = {
    design: entry,
    kind: { id: "ui" },
    source: { storage: null, workspaceId: "ws-acme", state: emptyTree },
    team: { name: "Development" },
    when: "9:04 AM",
    isNew: false,
    writing: null,
    isPointed: false,
    hasMenu: false,
    waits: false,
    onAsk: nothing,
    onShape: nothing,
    x: 224,
    y: 274,
    width: 204,
    height: 163,
    wide: false,
    ...props,
  };
  const root = createRootRoute();
  const page = createRoute({ getParentRoute: () => root, path: "/w/$workspace/design", component: () => createElement("ul", null, createElement(DesignTile, all)) });
  const router = createRouter({ routeTree: root.addChildren([page]), history: createMemoryHistory({ initialEntries: ["/w/acme/design"] }) });
  await router.load();
  const app = createElement(QueryClientProvider, { client: new QueryClient() }, createElement(RouterProvider, { router }));
  return smallDom(renderToStaticMarkup(app)).querySelector("li")!;
}

const link = (li: Awaited<ReturnType<typeof tile>>) => li.querySelector("a")!;
const buttons = (li: Awaited<ReturnType<typeof tile>>) => li.querySelectorAll("button").map((each) => each.getAttribute("aria-label"));

describe("a design on the wall", () => {
  it("is one link to the design, which says its name, where it is and when it changed", async () => {
    const li = await tile();
    expect(link(li).getAttribute("href")).toBe("/w/acme/design/invite-screen-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b");
    expect(link(li).textContent).toBe("Invite screenDevelopment · 9:04 AM");
    expect(li.querySelectorAll("a")).toHaveLength(1);
    expect(li.getAttribute("style")).toBe("left:224px;top:274px;width:204px");
  });

  it("says New beside the name, never in place of the end of it", async () => {
    const li = await tile({ isNew: true, design: { ...entry, stem: "A very long name for the banner at the harbor in January" } });
    const tag = li.querySelectorAll("span").find((each) => each.textContent === "New" && each.getAttribute("data-slot") === "tag")!;
    expect(tag).toBeDefined();
    // The name is cut in an element of its own, beside the tag.
    expect(tag.closest("[data-cut]")).toBeNull();
    expect(link(li).textContent).toContain("harbor in JanuaryNew");
  });

  it("names the kind only where the picture alone can't: a circuit board or a CAD model", async () => {
    expect(link(await tile({ kind: { id: "pcb" } })).textContent).toBe("Invite screenPCB · Development · 9:04 AM");
    expect(link(await tile({ kind: { id: "cad" } })).textContent).toBe("Invite screenCAD · Development · 9:04 AM");
    expect(link(await tile({ kind: null })).textContent).toBe("Invite screenDevelopment · 9:04 AM");
    expect(link(await tile({ kind: { id: "unknown", name: "sheet-metal" } })).textContent).toBe("Invite screenDevelopment · 9:04 AM");
  });

  it("has Ask about this and its menu beside the link, not in it", async () => {
    const li = await tile();
    expect(buttons(li)).toEqual(["Ask about this", "More for Invite screen"]);
    expect(link(li).querySelectorAll("button")).toHaveLength(0);
  });

  it("says when an agent works on it", async () => {
    const dots = async (writing: ReadonlySet<string> | null) => (await tile({ writing })).querySelectorAll("[aria-label]").filter((each) => each.getAttribute("aria-label") === "An agent is working on it");
    expect(await dots(new Set(["f1"]))).toHaveLength(1);
    expect(await dots(null)).toHaveLength(0);
  });

  it("is only gray while its place isn't sure, and still says its name", async () => {
    const li = await tile({ waits: true });
    expect(link(li).textContent).toBe("Invite screen");
    expect(buttons(li)).toEqual([]);
  });
});
