import { createRoute, lazyRouteComponent, redirect, type AnyRoute } from "@tanstack/react-router";
import { menuIcon } from "@/features/icons/drawings";
import { defineActivity } from "@/shell/activity";
import { validateSourceSearch } from "@/features/sources/search";
import { lookupsRoutes } from "@/features/lookups/routes";
import { skillsRoutes } from "@/features/skills/routes";
import { runnersRoutes } from "@/features/runners/routes";
import { isProviderId, validateAppSearch, validateDiscoverSearch } from "./discover/routes";
import { PluginsSidePanel } from "./side-panel";

const withoutSlash = (pathname: string) => pathname.replace(/\/+$/, "");

/**
 * Plugins: every app and what is connected, Built-in Lookups, Skills, Runners, each app's and each
 * plugin's page, and the workspace's policy. Settings › Plugins keeps what owners set once.
 */
export const pluginsActivity = defineActivity({
  id: "plugins",
  label: "Plugins",
  icon: menuIcon("plugins"),
  path: "/plugins",
  sidePanel: PluginsSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins",
      validateSearch: validateDiscoverSearch,
      beforeLoad: ({ location }) => {
        const search = location.search as Record<string, unknown>;
        // `?connect=notion` (a request in the Inbox) starts connecting on the app's own page.
        if (isProviderId(search.connect)) {
          const owner = search.owner === "me" ? "&owner=me" : "";
          throw redirect({ href: `${withoutSlash(location.pathname)}/discover/${search.connect}?connect=1${owner}`, replace: true });
        }
        // The lookups were a category here. They have a page.
        if (search.category === "lookups") throw redirect({ href: `${withoutSlash(location.pathname)}/lookups`, replace: true });
      },
      component: lazyRouteComponent(() => import("./discover/discover-page"), "DiscoverPage"),
    }),
    // Two old addresses of the page above keep working, with their query. Static segments win over `/plugins/$source`.
    ...["home", "discover"].map((old) =>
      createRoute({
        getParentRoute: () => parent,
        path: `/plugins/${old}`,
        beforeLoad: ({ location }) => {
          throw redirect({ href: `${withoutSlash(location.pathname).slice(0, -old.length - 1)}${location.searchStr}`, replace: true });
        },
      }),
    ),
    // The workspace's plugin policy: owners and admins.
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
    // Skills, the skills feature's page.
    ...skillsRoutes(parent),
    // Runners, the same pages as Settings › Runners, opened from the side panel.
    ...runnersRoutes(parent),
    // Lookups, the lookups feature's pages.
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
    // Custom plugins: add one, and a server's page (`{name}-{id}`).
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
