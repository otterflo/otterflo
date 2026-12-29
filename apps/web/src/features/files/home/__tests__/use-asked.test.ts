import { createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { whenAskedAgain } from "../use-asked";

/** A small app with Home at `/w/acme`, as the app's provider runs it: a change of the address loads it. */
async function app() {
  const root = createRootRoute();
  const home = createRoute({ getParentRoute: () => root, path: "/w/$workspace" });
  const history = createMemoryHistory({ initialEntries: ["/w/acme?ask=1"] });
  const router = createRouter({ routeTree: root.addChildren([home]), history, isServer: false, origin: "http://app.otterflo.localhost" });
  history.subscribe(() => void router.load());
  await router.load();
  const asked = vi.fn();
  return { asked, stop: whenAskedAgain(router, asked), go: (href: string) => router.navigate({ href } as never) };
}

describe("New, pressed on Home's own page", () => {
  it("asks for the box again each time, though the address stays", async () => {
    const { asked, go } = await app();
    await go("/w/acme?ask=1");
    await go("/w/acme?ask=1");
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("doesn't ask when the person goes somewhere else, or once nobody listens", async () => {
    const { asked, stop, go } = await app();
    await go("/w/birch");
    expect(asked).not.toHaveBeenCalled();
    stop();
    await go("/w/birch");
    expect(asked).not.toHaveBeenCalled();
  });
});
