import { useQueryClient } from "@tanstack/react-query";
import { createRoute, lazyRouteComponent, Outlet, useRouter, type AnyRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { RoutinesActivityIcon } from "@otterflo/ui/lib/activity-icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { routineKeys } from "./api";
import { parseRoutinesPath, validateNewRoutineSearch, validateRoutineSearch } from "./paths";
import { RoutinesSidePanel } from "./side-panel";
import type { Routine } from "./types";

/** Something modal is open: a dialog, a menu, a popover or the palette. Keys belong to it. */
function somethingOpen(): boolean {
  return Boolean(document.querySelector('[data-shortcut-scope="modal"][data-open], [role="dialog"], [role="menu"], [role="listbox"]'));
}

/**
 * On Routines pages C makes a routine (W48's "New routine C"), in the team folder in view, where
 * on other pages it makes a task (features/tasks/quick-create.ts leaves these pages to this).
 */
function useNewRoutineKey() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { workspace } = useActiveWorkspace();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.key.toLowerCase() !== "c" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isEditableTarget(event.target) || somethingOpen()) return;
      const location = parseRoutinesPath(router.state.location.pathname);
      if (location.view === "new" || location.view === "edit" || location.view === "elsewhere") return;
      let team: string | undefined;
      if (location.view === "team") team = location.teamId;
      if (location.view === "routine") team = queryClient.getQueryData<Routine>(routineKeys.detail(workspace.id, location.routineId))?.folder.teamId;
      event.preventDefault();
      void router.navigate({ ...at.newRoutine(), search: team ? { team } : {} } as never);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, queryClient, workspace.id]);
}

function RoutinesLayout() {
  useNewRoutineKey();
  return <Outlet />;
}

/**
 * Routines (W48–W53): agent runs that start by themselves, on a schedule, a change in a folder or
 * a signed webhook (contracts/routines.md). The person's own at `/routines`, the paused ones, each
 * team folder's, a routine's page and its editor. Each page loads when it is first opened.
 */
export const routinesActivity = defineActivity({
  id: "routines",
  label: "Routines",
  icon: RoutinesActivityIcon,
  path: "/routines",
  sidePanel: RoutinesSidePanel,
  routes: (parent: AnyRoute) => {
    const routines = createRoute({ getParentRoute: () => parent, path: "/routines", component: RoutinesLayout });
    const yours = createRoute({
      getParentRoute: () => routines,
      path: "/",
      component: lazyRouteComponent(() => import("./list-page"), "YourRoutinesPage"),
    });
    const paused = createRoute({
      getParentRoute: () => routines,
      path: "paused",
      component: lazyRouteComponent(() => import("./list-page"), "PausedRoutinesPage"),
    });
    const team = createRoute({
      getParentRoute: () => routines,
      path: "teams/$team",
      component: lazyRouteComponent(() => import("./list-page"), "TeamRoutinesPage"),
    });
    const create = createRoute({
      getParentRoute: () => routines,
      path: "new",
      validateSearch: validateNewRoutineSearch,
      component: lazyRouteComponent(() => import("./form-page"), "NewRoutinePage"),
    });
    // A routine by `{name}-{id}` (contracts/web-addresses.md); its editor under it.
    const routine = createRoute({
      getParentRoute: () => routines,
      path: "$routine",
      validateSearch: validateRoutineSearch,
      component: lazyRouteComponent(() => import("./routine-page"), "RoutinePage"),
    });
    const edit = createRoute({
      getParentRoute: () => routines,
      path: "$routine/edit",
      component: lazyRouteComponent(() => import("./form-page"), "EditRoutinePage"),
    });
    return [routines.addChildren([yours, paused, team, create, routine, edit])];
  },
});
