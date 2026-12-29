import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { appAt, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { createQueryClient } from "@/lib/query-client";
import { createAppRouter } from "@/router";
import { CommandPaletteContext } from "../command-palette-state";
import { NoPageHere, PageFailed } from "../no-page";

vi.mock("@/features/empty/missing-page", async (original) => {
  const { MissingPage } = await original<typeof import("@/features/empty/missing-page")>();
  return { MissingPage: (page: Parameters<typeof MissingPage>[0]) => createElement("section", { "data-name": page.name }, createElement(MissingPage, page)) };
});

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
});

/** The parts of the app on the page: the workspace's frame, the open section, and whether something isn't there. */
const partsOf = ({ router }: Awaited<ReturnType<typeof appAt>>) =>
  router.state.matches.map(({ routeId, status }) => `${routeId.split("/").at(-1)}${status === "success" ? "" : ` ${status}`}`);

describe("an address nothing is at", () => {
  it("keeps the frame in a workspace, with no section open and no chat that nobody asked for", async () => {
    const app = await appAt("/w/acme/january-plan");
    expect(partsOf(app)).toEqual(["__root__", "$workspace", "shell", "$"]);
    expect(app.place()).toMatchObject({ section: null, chat: null, page: true });
    // It has to be the last one asked: every page there is comes first.
    for (const path of ["", "/tasks", "/history", "/settings/account", "/routines", "/search"]) expect(partsOf(await appAt(`/w/acme${path}`)), path).not.toContain("$");
  });

  it("keeps the frame and the section, where a page says so itself", async () => {
    const parts = partsOf(await appAt("/w/acme/repos/acme-app-11111111111141118111111111111111/pulls/abc"));
    expect(parts.slice(0, 4)).toEqual(["__root__", "$workspace", "shell", "code notFound"]);
  });

  it("offers a search for what the address ends with", async () => {
    const app = await appAt("/w/acme/layoffs/january-plan");
    const html = app.drawn(createElement(CommandPaletteContext, { value: { open: () => undefined, close: () => undefined } }, createElement(NoPageHere)));
    expect(html).toContain('data-name="january-plan"');
    expect(html).toContain("Search for it");
    expect(html).not.toContain("layoffs");
  });

  it("leads back to Otterflo from outside a workspace", async () => {
    const { router } = await appAt("/january-plan");
    const html = renderToStaticMarkup(createElement(RouterProvider, { router }));
    expect(html).toContain("Check the address for a typo.");
    expect(html).toMatch(/<a [^>]*href="\/"[^>]*>Go to Otterflo<\/a>/);
  });
});

describe("a page that failed", () => {
  it("is heard of from the start, when its code can't be fetched", () => {
    const addEventListener = vi.fn();
    vi.stubGlobal("window", { addEventListener });
    createAppRouter(createQueryClient(), { history: createMemoryHistory(), isServer: false, origin: "http://app.otterflo.localhost", scrollRestoration: false });
    vi.stubGlobal("window", undefined);
    expect(addEventListener.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(["vite:preloadError", "error"]));
  });

  it("offers to try again, and while the browser is offline says that the page comes by itself", async () => {
    const app = await appAt("/w/acme/tasks");
    const failed = (onLine: boolean) => {
      vi.stubGlobal("navigator", { ...navigator, platform: "MacIntel", onLine });
      return app.drawn(createElement(PageFailed));
    };
    expect(failed(true)).toMatch(/<h1[^>]*>Something went wrong<\/h1>.*Try again<\/button>/);
    expect(failed(false)).toMatch(/<h1[^>]*>You’re offline<\/h1>.*This page opens once you’re connected again\./);
    expect(failed(false)).not.toContain("Try again");
  });
});
