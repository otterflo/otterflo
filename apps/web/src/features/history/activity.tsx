import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { menuIcon } from "@/features/icons/drawings";
import { defineActivity } from "@/shell/activity";
import { HistorySidePanel } from "./side-panel";

/** History: what people and agents changed, newest first. */
export const historyActivity = defineActivity({
  id: "history",
  label: "History",
  icon: menuIcon("history"),
  path: "/history",
  sidePanel: HistorySidePanel,
  routes: (parent: AnyRoute) => [createRoute({ getParentRoute: () => parent, path: "/history", component: lazyRouteComponent(() => import("./history-page"), "HistoryPage") })],
});
