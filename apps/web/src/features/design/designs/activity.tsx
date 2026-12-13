import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { DesignActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { defineActivity } from "@/shell/activity";
import { DesignSidePanel } from "./side-panel";

/**
 * Design: every design in the workspace the person can open (designs/designs-page.tsx), and a
 * design open full width at `/design/{name}-{id}` (designs/design-page.tsx; contracts/design.md,
 * "Where a design opens"). Its side panel lists the designs by teamspace and project, as every
 * activity's does (./side-panel.tsx); ⌘B hides it to give the canvas the width.
 */
export const designActivity = defineActivity({
  id: "design",
  label: "Designs",
  icon: DesignActivityIcon,
  path: "/design",
  sidePanel: DesignSidePanel,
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
