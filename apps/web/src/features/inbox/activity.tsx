import { createRoute, lazyRouteComponent, type AnyRoute } from "@tanstack/react-router";
import { InboxActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { useRunsActivitySync } from "@/features/chats/use-runs";
import { defineActivity } from "@/shell/activity";
import { useRegisteredInboxCount } from "./row-registry";
import { validateInboxSearch } from "./search";
import { InboxSidePanel } from "./side-panel";
import { useInboxItems } from "./use-inbox";

/**
 * The Inbox's activity bar count: what needs the person (W24). Every shell page shows the
 * activity bar, so this hook also keeps the status bar and the files' "agent at work" marks on
 * the workspace's real runs.
 */
function useInboxBadge(): number | null {
  useRunsActivitySync();
  const inbox = useInboxItems();
  // Rows other features register (./row-registry.ts): budgets and requests to go over them.
  const registered = useRegisteredInboxCount();
  return inbox.loaded ? inbox.needsYou.length + registered : null;
}

export const inboxActivity = defineActivity({
  id: "inbox",
  label: "Inbox",
  icon: InboxActivityIcon,
  path: "/inbox",
  useBadge: useInboxBadge,
  sidePanel: InboxSidePanel,
  // The page loads when it's first opened; the badge and the side panel need only ./use-inbox.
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
