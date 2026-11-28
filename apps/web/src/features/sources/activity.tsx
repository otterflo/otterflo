import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { ConnectIcon } from "@otterflo/ui/lib/icons";
import { defineActivity } from "@/shell/activity";
import { SourcesSidePanel } from "./side-panel";
import { validateSourceSearch } from "./search";

/**
 * Plugins (W38, W39; was Connections until 2026-11-28): the databases mounted in the person's
 * team folders, each with its tables, and for owners and admins its masking and access.
 * Connecting one is in Settings › Plugins (W37).
 */
export const sourcesActivity = defineActivity({
  id: "plugins",
  label: "Plugins",
  icon: ConnectIcon,
  path: "/plugins",
  sidePanel: SourcesSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins",
      component: lazyRouteComponent(() => import("./source-page"), "PluginsHome"),
    }),
    createRoute({
      getParentRoute: () => parent,
      // `{name}-{id}` (contracts/web-addresses.md).
      path: "/plugins/$source",
      validateSearch: validateSourceSearch,
      component: lazyRouteComponent(() => import("./source-page"), "SourcePage"),
    }),
  ],
});
