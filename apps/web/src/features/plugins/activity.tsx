import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { PluginsActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { defineActivity } from "@/shell/activity";
import { validateSourceSearch } from "@/features/sources/search";
import { isCategory } from "./home";
import { validateAppSearch, validateDiscoverSearch } from "./discover/routes";
import { PluginsSidePanel } from "./side-panel";
import type { PluginGroup } from "./types";

/** The home's query (contracts/web-addresses.md): the catalog filtered to a group, a search, a provider to connect at once. */
export interface PluginsHomeSearch {
  /** One group of the catalog, or `all`: the catalog alone. */
  category?: PluginGroup | "all";
  q?: string;
  /** Starts connecting this provider once the catalog loads: the Inbox's Connect on a request. */
  connect?: string;
  /** With `connect`: the person's own account ("Only me"), for a team that uses it each person's way. */
  owner?: "me";
}

export function validatePluginsHomeSearch(search: Record<string, unknown>): PluginsHomeSearch {
  return {
    ...(isCategory(search.category) || search.category === "all" ? { category: search.category } : {}),
    ...(typeof search.q === "string" && search.q.trim() ? { q: search.q.slice(0, 100) } : {}),
    ...(typeof search.connect === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(search.connect) ? { connect: search.connect } : {}),
    ...(search.owner === "me" ? { owner: "me" as const } : {}),
  };
}

/**
 * Plugins (W142, W142b; contracts/plugins.md, "The Plugins activity"): the home (what is connected,
 * lately, what agents asked for, the catalog by group), each plugin's page, and Connect Postgres.
 * Settings › Plugins keeps the owner parts.
 */
export const pluginsActivity = defineActivity({
  id: "plugins",
  label: "Plugins",
  icon: PluginsActivityIcon,
  path: "/plugins",
  sidePanel: PluginsSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins",
      validateSearch: validatePluginsHomeSearch,
      component: lazyRouteComponent(() => import("./home-page"), "PluginsHomePage"),
    }),
    // Discover (P12 to P15; contracts/lookups.md, "Addresses"): static segments win over `/plugins/$source`.
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/discover",
      validateSearch: validateDiscoverSearch,
      component: lazyRouteComponent(() => import("./discover/discover-page"), "DiscoverPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/discover/$provider",
      validateSearch: validateAppSearch,
      component: lazyRouteComponent(() => import("./discover/app-page"), "AppPage"),
    }),
    // Lookups (P9 to P11): until features/lookups lands, `...lookupsRoutes(parent)` from its routes.ts replaces these two.
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/lookups",
      component: lazyRouteComponent(() => import("./discover/lookups-page-stub"), "LookupsPageStub"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/lookups/$category",
      component: lazyRouteComponent(() => import("./discover/lookups-page-stub"), "LookupsPageStub"),
    }),
    createRoute({
      getParentRoute: () => parent,
      // `{handle}-{id}` (contracts/web-addresses.md).
      path: "/plugins/accounts/$account",
      component: lazyRouteComponent(() => import("./account-page"), "AccountPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      // GitHub's install page comes back here with `?github=` (contracts/github.md).
      path: "/plugins/github",
      component: lazyRouteComponent(() => import("./github-page"), "GithubPluginPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/postgres/new",
      component: lazyRouteComponent(() => import("@/features/sources/connect-page"), "ConnectSourcePage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      // A database: `{name}-{id}` (contracts/web-addresses.md).
      path: "/plugins/$source",
      validateSearch: validateSourceSearch,
      component: lazyRouteComponent(() => import("@/features/sources/source-page"), "SourcePage"),
    }),
  ],
});
