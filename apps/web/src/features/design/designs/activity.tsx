import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { menuIcon } from "@/features/icons/drawings";
import { defineActivity } from "@/shell/activity";
import { validateDesignSearch } from "./routing";
import { validateDesignsSearch } from "./search";
import { DesignSidePanel } from "./side-panel";

/**
 * Designs: every design and brand kit in the workspace the person can open (designs/designs-page.tsx),
 * and one of them open at `/design/{name}-{id}` (designs/design-page.tsx; contracts/design.md, "Where a
 * design opens"). Its side panel lists them by team folder and project (./side-panel.tsx); ⌘B hides it
 * to give the canvas the width.
 */
export const designActivity = defineActivity({
  id: "design",
  label: "Designs",
  icon: menuIcon("design"),
  path: "/design",
  sidePanel: DesignSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/design",
      validateSearch: validateDesignsSearch,
      component: lazyRouteComponent(() => import("./designs-page"), "DesignsPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/design/$design",
      validateSearch: validateDesignSearch,
      component: lazyRouteComponent(() => import("./design-page"), "DesignPage"),
    }),
  ],
});
