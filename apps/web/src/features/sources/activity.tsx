import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { ConnectIcon } from "@otterflo/ui/lib/icons";
import { defineActivity } from "@/shell/activity";
import { SourcesSidePanel } from "./side-panel";
import { validateSourceSearch } from "./search";

/**
 * Connections (W38, W39): the databases mounted in the person's team folders, each with its
 * tables, and for owners and admins its masking and access. Connecting one is in Settings (W37).
 */
export const sourcesActivity = defineActivity({
  id: "connections",
  label: "Connections",
  icon: ConnectIcon,
  path: "/connections",
  sidePanel: SourcesSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/connections",
      component: lazyRouteComponent(() => import("./source-page"), "ConnectionsHome"),
    }),
    createRoute({
      getParentRoute: () => parent,
      // `{name}-{id}` (contracts/web-addresses.md).
      path: "/connections/$source",
      validateSearch: validateSourceSearch,
      component: lazyRouteComponent(() => import("./source-page"), "SourcePage"),
    }),
  ],
});
