import { createRootRoute, isRedirect } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { requestPalette, takePaletteRequest } from "@/shell/command-palette-state";
import { at, legacyTarget } from "@/lib/links";
import { openingOfAddress, searchRoute } from "../route";

/*
 * `/search`, the Search page's address, opens the ⌘K palette over Home. The router runs as a
 * server in tests (no document), where it doesn't follow redirects, so these call the route's own
 * steps: its address is read, then its `beforeLoad` asks for the palette and sends the router on.
 */

interface RouteSteps {
  validateSearch: (search: Record<string, unknown>) => unknown;
  beforeLoad: (context: { search: unknown; params: Record<string, string>; preload: boolean }) => unknown;
}
const steps = searchRoute(createRootRoute()).options as unknown as RouteSteps & { path: string };

/** Visits `/w/acme/search?…` (or preloads it): where the router is sent. */
function visit(search: Record<string, unknown>, preload = false): { to?: string; params?: Record<string, string>; replace?: boolean } {
  try {
    steps.beforeLoad({ search: steps.validateSearch(search), params: { workspace: "acme" }, preload });
  } catch (thrown) {
    if (isRedirect(thrown)) return thrown.options as never;
    throw thrown;
  }
  throw new Error("The route didn't send the router on.");
}

afterEach(() => {
  // Nothing left over for the next test.
  takePaletteRequest("acme");
});

describe("a /search link", () => {
  it("is the old page's address", () => {
    expect(steps.path).toBe("/search");
    expect(at.search().to).toBe("/w/$workspace/search");
  });

  it("lands on Home, in place of the link, with the palette asked for: the query typed and the filters chosen, to search", () => {
    expect(visit({ q: "churn model", kind: "task", team: "team-1" })).toMatchObject({ ...at.home(), params: { workspace: "acme" }, replace: true });
    expect(takePaletteRequest("acme")).toEqual({ query: "churn model", filters: { kind: "task", team: "team-1" }, ask: false, search: true });
    // Taken once.
    expect(takePaletteRequest("acme")).toBeNull();
  });

  it("opens an empty palette for a bare /search, and asks when the old Ask link says so", () => {
    visit({});
    expect(takePaletteRequest("acme")).toEqual({ query: "", filters: { kind: null, team: null }, ask: false, search: true });
    visit({ q: "why did churn rise", ask: "1" });
    expect(takePaletteRequest("acme")).toMatchObject({ query: "why did churn rise", ask: true });
  });

  it("drops a kind search doesn't know", () => {
    visit({ q: "churn", kind: "people" });
    expect(takePaletteRequest("acme")?.filters).toEqual({ kind: null, team: null });
  });

  it("asks for the palette only when the address is visited, never when a link to it preloads", () => {
    expect(visit({ q: "churn" }, true)).toMatchObject({ replace: true });
    expect(takePaletteRequest("acme")).toBeNull();
  });

  it("keeps an old link without /w/ working: it goes through the same address", () => {
    expect(legacyTarget("/search", "?q=launch&kind=file")).toBe("/search?q=launch&kind=file");
  });
});

describe("a palette asked for from outside React", () => {
  it("opens only in the workspace the link named", () => {
    requestPalette({ workspace: "acme", opening: openingOfAddress({ q: "churn" }) });
    expect(takePaletteRequest("other")).toBeNull();
    expect(takePaletteRequest("acme")?.query).toBe("churn");
  });

  it("asks only with something to ask about", () => {
    expect(openingOfAddress({ ask: true }).ask).toBe(false);
    expect(openingOfAddress({ q: "churn", ask: true }).ask).toBe(true);
  });
});
