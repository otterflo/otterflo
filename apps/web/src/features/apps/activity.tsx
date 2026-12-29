import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { menuIcon } from "@/features/icons/drawings";
import { defineActivity } from "@/shell/activity";
import { AppsSidePanel } from "./side-panel";

/** Apps: every app in Otterflo with what is in it, and which of them are in the person's left menu (./apps-page.tsx). */
export const appsActivity = defineActivity({
  id: "apps",
  label: "Apps",
  icon: menuIcon("apps"),
  path: "/apps",
  sidePanel: AppsSidePanel,
  routes: (parent: AnyRoute) => [
    createRoute({ getParentRoute: () => parent, path: "/apps", component: lazyRouteComponent(() => import("./apps-page"), "AppsPage") }),
  ],
});
