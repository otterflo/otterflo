import { createRoute, type AnyRoute } from "@tanstack/react-router";
import type { ActivityDefinition } from "./activity";

/**
 * Each activity gets a pathless layout route, tagged with its id in `staticData`, and its main
 * views as children. The shell finds the open activity from the matched routes.
 */
export function activityRoute(parent: AnyRoute, activity: ActivityDefinition): AnyRoute {
  const layout = createRoute({
    getParentRoute: () => parent,
    id: activity.id,
    staticData: { activity: activity.id },
  });
  return layout.addChildren([...activity.routes(layout)]);
}

/** Activities placed in the shell (activity bar, side panel, status bar) and on their own page. */
export function activityRoutes(
  activities: readonly ActivityDefinition[],
  parents: { shell: AnyRoute; page: AnyRoute },
): { shell: AnyRoute[]; page: AnyRoute[] } {
  return {
    shell: activities
      .filter((activity) => (activity.placement ?? "shell") === "shell")
      .map((activity) => activityRoute(parents.shell, activity)),
    page: activities.filter((activity) => activity.placement === "page").map((activity) => activityRoute(parents.page, activity)),
  };
}
