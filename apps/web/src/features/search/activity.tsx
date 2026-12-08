import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { SearchActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { defineActivity } from "@/shell/activity";
import { validateSearchAddress } from "./search-state";

/**
 * Search (W45, W140): the results page, `/search?q=&kind=&team=`, with no side panel (the
 * notes card's default): Kind and Team are in the bar, recent searches on the empty page. The
 * page loads when it's first opened.
 */
export const searchActivity = defineActivity({
  id: "search",
  label: "Search",
  icon: SearchActivityIcon,
  path: "/search",
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/search",
      validateSearch: validateSearchAddress,
      component: lazyRouteComponent(() => import("./search-page"), "SearchPage"),
    }),
  ],
});
