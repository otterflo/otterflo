import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { DesignActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { defineActivity } from "@/shell/activity";

/**
 * Design: every design in the workspace the person can open (designs/designs-page.tsx), and a
 * design open full width at `/design/{name}-{id}` (designs/design-page.tsx; contracts/design.md,
 * "Where a design opens"). No side panel: nothing sits beside the canvas.
 */
export const designActivity = defineActivity({
  id: "design",
  label: "Design",
  icon: DesignActivityIcon,
  path: "/design",
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/design",
      component: lazyRouteComponent(() => import("./designs-page"), "DesignsPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/design/$design",
      component: lazyRouteComponent(() => import("./design-page"), "DesignPage"),
    }),
  ],
});
