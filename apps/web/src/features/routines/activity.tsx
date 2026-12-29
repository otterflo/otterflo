import { createRoute, lazyRouteComponent, Outlet, redirect, useRouter, type AnyRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { composing } from "@/lib/composing";
import { at, idFromSlug } from "@/lib/links";
import { menuIcon } from "@/features/icons/drawings";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import { defineActivity } from "@/shell/activity";
import { openRoutineId, parseRoutinesPath, validateNewRoutineSearch, validateRoutineSearch } from "./paths";
import { newRoutineTarget, RoutinesSidePanel } from "./side-panel";
import { useFreshRoutines } from "./use-routines";

/** Something modal is open: a dialog, a menu, a popover or the palette. Keys belong to it. */
function somethingOpen(): boolean {
  return Boolean(document.querySelector('[data-shortcut-scope="modal"][data-open], [role="dialog"], [role="menu"], [role="listbox"]'));
}

/**
 * On Routines pages C makes a routine, where on other pages it makes a task
 * (features/tasks/quick-create.ts leaves these pages to this). It goes where + New routine puts it.
 */
function useNewRoutineKey() {
  const router = useRouter();
  const { chosen } = useTeamFilter();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || composing(event)) return;
      if (event.key.toLowerCase() !== "c" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isEditableTarget(event.target) || somethingOpen()) return;
      const location = parseRoutinesPath(router.state.location.pathname);
      if (location.view === "new" || location.view === "edit" || location.view === "elsewhere") return;
      event.preventDefault();
      void router.navigate(newRoutineTarget(chosen ?? undefined, openRoutineId(location)) as never);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, chosen]);
}

function RoutinesLayout() {
  useNewRoutineKey();
  useFreshRoutines();
  return <Outlet />;
}

/**
 * Routines: agent runs that start by themselves, on a schedule, a change in a folder, a webhook, an email or
 * something on GitHub (contracts/routines.md). All of them at `/routines` (`?team=`: one team folder's), the
 * paused ones, a routine's page and its editor. Each page loads when it is first opened.
 */
export const routinesActivity = defineActivity({
  id: "routines",
  label: "Routines",
  icon: menuIcon("routines"),
  path: "/routines",
  sidePanel: RoutinesSidePanel,
  routes: (parent: AnyRoute) => {
    const routines = createRoute({ getParentRoute: () => parent, path: "/routines", component: RoutinesLayout });
    const all = createRoute({
      getParentRoute: () => routines,
      path: "/",
      component: lazyRouteComponent(() => import("./list-page"), "AllRoutinesPage"),
    });
    const paused = createRoute({
      getParentRoute: () => routines,
      path: "paused",
      component: lazyRouteComponent(() => import("./list-page"), "PausedRoutinesPage"),
    });
    // A team folder's had an address of their own: now the same list shows only them.
    const team = createRoute({
      getParentRoute: () => routines,
      path: "teams/$team",
      beforeLoad: ({ params, search }) => {
        const { workspace, team } = params as { workspace: string; team: string };
        throw redirect({ to: at.routines().to, params: { workspace }, search: { ...(search as Record<string, unknown>), team: idFromSlug(team) ?? undefined }, replace: true });
      },
    });
    const create = createRoute({
      getParentRoute: () => routines,
      path: "new",
      validateSearch: validateNewRoutineSearch,
      component: lazyRouteComponent(() => import("./new-page"), "NewRoutinePage"),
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
    return [routines.addChildren([all, paused, team, create, routine, edit])];
  },
});
