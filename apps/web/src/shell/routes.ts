import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { leadsTo } from "@/features/chats/beside/route";
import type { ActivityDefinition } from "./activity";
import { NoPageHere, PageFailed } from "./no-page";

/**
 * Each activity gets a pathless layout route, tagged with its id in `staticData`, and its main
 * views as children. The shell finds the open activity from the matched routes. A view that fails, or
 * that isn't there, gives way in its own place, and the shell stays.
 */
export function activityRoute(parent: AnyRoute, activity: ActivityDefinition): AnyRoute {
  const layout = createRoute({
    getParentRoute: () => parent,
    id: activity.id,
    staticData: { activity: activity.id },
    // A link says which section it leads to, so the chat beside the page knows whether it comes along.
    search: { middlewares: [leadsTo(activity.id)] },
    errorComponent: PageFailed,
    notFoundComponent: NoPageHere,
  });
  return layout.addChildren([...activity.routes(layout)]);
}

/** Every section's routes, under the shell: beside the left menu and the side panel. So is any address none of them has. */
export function activityRoutes(activities: readonly ActivityDefinition[], shell: AnyRoute): AnyRoute[] {
  return [...activities.map((activity) => activityRoute(shell, activity)), createRoute({ getParentRoute: () => shell, path: "$", component: NoPageHere })];
}
