import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { ShapesIcon } from "@otterflo/ui/lib/icons";
import { defineActivity } from "@/shell/activity";

/** Design: every design in the workspace the person can open (designs/designs-page.tsx). */
export const designActivity = defineActivity({
  id: "design",
  label: "Design",
  icon: ShapesIcon,
  path: "/design",
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/design",
      component: lazyRouteComponent(() => import("./designs-page"), "DesignsPage"),
    }),
  ],
});
