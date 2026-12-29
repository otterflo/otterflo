import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { useRunsActivitySync } from "@/features/chats/use-runs";
import { menuIcon } from "@/features/icons/drawings";
import { defineActivity } from "@/shell/activity";
import { useInboxCount } from "./row-registry";
import { validateInboxSearch } from "./search";
import { InboxSidePanel } from "./side-panel";

/**
 * The count on the Inbox in the left menu: what needs the person (W24). The menu is there on every
 * page, so this hook also keeps the agents at work in the workspace row, and the files' "agent at
 * work" marks, on the workspace's real runs.
 */
function useInboxBadge(): number | null {
  useRunsActivitySync();
  return useInboxCount();
}

export const inboxActivity = defineActivity({
  id: "inbox",
  label: "Inbox",
  icon: menuIcon("inbox"),
  path: "/inbox",
  useBadge: useInboxBadge,
  sidePanel: InboxSidePanel,
  // The page loads when it's first opened, and each kind's own page after it (./lazy-view.tsx): the badge and the side panel need only the lists.
  routes: (parent: AnyRoute) => [
    createRoute({
      getParentRoute: () => parent,
      path: "/inbox",
      validateSearch: validateInboxSearch,
      component: lazyRouteComponent(() => import("./inbox-page"), "InboxPage"),
    }),
    // In flight, beside the Inbox: everything the person's agents are carrying (features/swarms/in-flight-page.tsx).
    createRoute({
      getParentRoute: () => parent,
      path: "/in-flight",
      component: lazyRouteComponent(() => import("@/features/swarms/in-flight-page"), "InFlightPage"),
    }),
    // An approval card's own page, which an agent's terminal links to (contracts/agents-anywhere.md, "Asking").
    createRoute({
      getParentRoute: () => parent,
      path: "/approvals/$approval",
      component: lazyRouteComponent(() => import("@/features/agent-connections/approval-page"), "ApprovalPage"),
    }),
  ],
});
