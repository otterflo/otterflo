import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { Search01Icon } from "@otterflo/ui/lib/icons";
import { defineActivity } from "@/shell/activity";
import { validateSearchAddress } from "./search-state";
import { SearchSidePanel } from "./side-panel";

/**
 * Search (W45): the side panel's kinds, teams and recent searches, and the results page,
 * `/search?q=&kind=&team=`. The page loads when it's first opened.
 */
export const searchActivity = defineActivity({
  id: "search",
  label: "Search",
  icon: Search01Icon,
  path: "/search",
  sidePanel: SearchSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/search",
      validateSearch: validateSearchAddress,
      component: lazyRouteComponent(() => import("./search-page"), "SearchPage"),
    }),
  ],
});
