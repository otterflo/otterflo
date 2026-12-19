/*
 * The Lookups pages' addresses (contracts/lookups.md, "Addresses"; contracts/web-addresses.md):
 * `/w/{ws}/plugins/lookups` (`?tab=off`, `?q=`) and `/w/{ws}/plugins/lookups/{category}`
 * (`?lookup=<id>`). The Plugins activity mounts them with `...lookupsRoutes(parent)`; the static
 * `lookups` segment wins over `/plugins/$source`.
 */
import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { WORKSPACE, type Target } from "@/lib/links";

export interface LookupsSearch {
  tab?: "off";
  q?: string;
}

export interface LookupCategorySearch {
  /** Scrolls to and highlights one lookup's row. */
  lookup?: string;
}

const LOOKUP_ID = /^[a-z][a-z0-9_]{0,63}$/;

export function validateLookupsSearch(search: Record<string, unknown>): LookupsSearch {
  return {
    ...(search.tab === "off" ? { tab: "off" as const } : {}),
    ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.slice(0, 100) } : {}),
  };
}

export function validateLookupCategorySearch(search: Record<string, unknown>): LookupCategorySearch {
  return typeof search.lookup === "string" && LOOKUP_ID.test(search.lookup) ? { lookup: search.lookup } : {};
}

/** Where the Lookups pages are, for `<Link {...lookupsAt.page()} />` and `navigate(...)`. */
export const lookupsAt = {
  page: (): Target => ({ to: `${WORKSPACE}/plugins/lookups` }),
  category: (category: string): Target => ({ to: `${WORKSPACE}/plugins/lookups/$category`, params: { category } }),
  /** Discover's pages (WEB-DISCOVER's routes): the catalog, and an app's page. */
  discover: (): Target => ({ to: `${WORKSPACE}/plugins/discover` }),
  discoverApp: (provider: string): Target => ({ to: `${WORKSPACE}/plugins/discover/$provider`, params: { provider } }),
};

/** P9 and P10 (P11 is P10 with its menu open), under the Plugins activity's layout route. */
export function lookupsRoutes(parent: AnyRoute) {
  return [
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/lookups",
      validateSearch: validateLookupsSearch,
      component: lazyRouteComponent(() => import("./lookups-page"), "LookupsPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/lookups/$category",
      validateSearch: validateLookupCategorySearch,
      component: lazyRouteComponent(() => import("./category-page"), "LookupCategoryPage"),
    }),
  ] as const;
}
