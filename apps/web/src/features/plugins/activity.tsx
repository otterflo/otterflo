import { createRoute, lazyRouteComponent, redirect, type AnyRoute } from "@tanstack/react-router";
import { PluginsActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { defineActivity } from "@/shell/activity";
import { validateSourceSearch } from "@/features/sources/search";
import { isCategory } from "./home";
import { lookupsRoutes } from "@/features/lookups/routes";
import { skillsRoutes } from "@/features/skills/routes";
import { runnersRoutes } from "@/features/runners/routes";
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
 * Plugins (W142, W142b, P16, P17; contracts/plugins.md, "The Plugins activity"): the Plugins page
 * (Discover, renamed), Built-in Lookups, Skills, Runners, each app's and each plugin's page, and Connect
 * Postgres. The old home stays at `/plugins/home`. Settings › Plugins keeps the owner parts.
 */
export const pluginsActivity = defineActivity({
  id: "plugins",
  label: "Plugins",
  icon: PluginsActivityIcon,
  path: "/plugins",
  sidePanel: PluginsSidePanel,
  routes: (parent: AnyRoute) => [
    // The Plugins page (P16): Discover renamed, the section's main page (2026-12-19). The old home's
    // `?connect=` (the Inbox's Connect on a request) still starts connecting there.
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins",
      validateSearch: validateDiscoverSearch,
      beforeLoad: ({ location }) => {
        const search = location.search as Record<string, unknown>;
        if (typeof search.connect === "string") throw redirect({ href: `${location.pathname.replace(/\/+$/, "")}/home${location.searchStr}`, replace: true });
      },
      component: lazyRouteComponent(() => import("./discover/discover-page"), "DiscoverPage"),
    }),
    // The old home (W142): out of the side panel, still here by its address.
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/home",
      validateSearch: validatePluginsHomeSearch,
      component: lazyRouteComponent(() => import("./home-page"), "PluginsHomePage"),
    }),
    // Discover's old address goes to the Plugins page, with its category, search and tab. Static segments win over `/plugins/$source`.
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/discover",
      beforeLoad: ({ location }) => {
        throw redirect({ href: `${location.pathname.replace(/\/discover\/*$/, "")}${location.searchStr}`, replace: true });
      },
    }),
    // The workspace's plugin policy (P19): owners and admins. Static segments win over `/plugins/$source`.
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/policy",
      component: lazyRouteComponent(() => import("./policy-page"), "PluginPolicyPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/discover/$provider",
      validateSearch: validateAppSearch,
      component: lazyRouteComponent(() => import("./discover/app-page"), "AppPage"),
    }),
    // Skills (P17), the skills feature's page.
    ...skillsRoutes(parent),
    // Runners (W99 to W101), the same pages as Settings › Runners, opened from the side panel.
    ...runnersRoutes(parent),
    // Lookups (P9 to P11), the lookups feature's pages.
    ...lookupsRoutes(parent),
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
    // Custom plugins (P21, P22): add one, and a server's page (`{name}-{id}`). Static segments win over `/plugins/$source`.
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/custom/new",
      component: lazyRouteComponent(() => import("./custom/add-page"), "AddCustomPluginPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/custom/$server",
      component: lazyRouteComponent(() => import("./custom/server-page"), "CustomServerPage"),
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
