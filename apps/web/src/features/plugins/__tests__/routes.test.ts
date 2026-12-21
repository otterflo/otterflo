import { createRootRoute, isRedirect, type AnyRoute } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { pluginsActivity } from "../activity";

/*
 * The Plugins section's addresses (P16, P17): `/plugins` is the Plugins page (Discover renamed),
 * Discover's old address goes there with its query, the old home's `?connect=` goes to
 * `/plugins/home`, and Skills sits at `/plugins/skills`.
 */
const routes = pluginsActivity.routes(createRootRoute() as unknown as AnyRoute) as unknown as Array<{ options: { path: string; beforeLoad?: (context: unknown) => unknown } }>;
const route = (path: string) => routes.find((candidate) => candidate.options.path === path)!;

function redirectOf(path: string, pathname: string, searchStr: string, search: Record<string, unknown> = {}): string | null {
  try {
    route(path).options.beforeLoad?.({ location: { pathname, searchStr, search } });
  } catch (error) {
    if (isRedirect(error)) return (error as { options: { href?: string } }).options.href ?? null;
    throw error;
  }
  return null;
}

describe("the Plugins section's addresses", () => {
  it("has the Plugins page, the old home, Discover's old address, app pages and Skills", () => {
    const paths = routes.map((candidate) => candidate.options.path);
    for (const path of ["/plugins", "/plugins/home", "/plugins/discover", "/plugins/discover/$provider", "/plugins/skills", "/plugins/lookups"]) expect(paths).toContain(path);
    // Static segments come before `/plugins/$source`, a database's page.
    expect(paths.indexOf("/plugins/skills")).toBeLessThan(paths.indexOf("/plugins/$source"));
    expect(paths.indexOf("/plugins/home")).toBeLessThan(paths.indexOf("/plugins/$source"));
    // Custom plugins: add one, and a server's page.
    for (const path of ["/plugins/custom/new", "/plugins/custom/$server"]) expect(paths.indexOf(path)).toBeLessThan(paths.indexOf("/plugins/$source"));
  });

  it("sends Discover's old address to the Plugins page, keeping its category, search and tab", () => {
    expect(redirectOf("/plugins/discover", "/w/acme/plugins/discover", "?category=sales_crm&q=hub")).toBe("/w/acme/plugins?category=sales_crm&q=hub");
    expect(redirectOf("/plugins/discover", "/w/acme/plugins/discover/", "?tab=connected")).toBe("/w/acme/plugins?tab=connected");
    expect(redirectOf("/plugins/discover", "/w/acme/plugins/discover", "")).toBe("/w/acme/plugins");
  });

  it("sends the old home's Connect on a request to the old home, and leaves the Plugins page alone otherwise", () => {
    expect(redirectOf("/plugins", "/w/acme/plugins", "?connect=notion&owner=me", { connect: "notion", owner: "me" })).toBe("/w/acme/plugins/home?connect=notion&owner=me");
    expect(redirectOf("/plugins", "/w/acme/plugins", "?tab=connected", { tab: "connected" })).toBeNull();
  });
});
