/*
 * Runners' addresses (W99 to W101; contracts/web-addresses.md): the same three pages in two places,
 * Settings › Runners (`/w/{ws}/settings/runners`, `…/new`, `…/{name}-{id}`) and the Plugins
 * activity (`/w/{ws}/plugins/runners`, …), opened from the side panel's Runners row. A page links
 * within the place it was opened in. The Plugins activity mounts its copies with
 * `...runnersRoutes(parent)`; the static `runners` segment wins over `/plugins/$source`.
 */
import { createRoute, lazyRouteComponent, useRouterState, type AnyRoute } from "@tanstack/react-router";
import { namedParam, type NamedRef, type Target, WORKSPACE, workspaceRelativePath } from "@/lib/links";

export type RunnersPlace = "settings" | "plugins";

/** Where Runners' pages are, in Settings or in the Plugins activity. */
export function runnersAt(place: RunnersPlace) {
  const base = `${WORKSPACE}/${place}/runners`;
  return {
    list: (): Target => ({ to: base }),
    add: (): Target => ({ to: `${base}/new` }),
    runner: (runner: NamedRef): Target => ({ to: `${base}/$runner`, params: { runner: namedParam(runner) } }),
  };
}

/** The place a workspace-relative path is in: the Plugins activity's copies, or Settings. */
export function runnersPlaceOf(rest: string): RunnersPlace {
  return rest === "/plugins/runners" || rest.startsWith("/plugins/runners/") ? "plugins" : "settings";
}

/** The place the current page is in. */
export function useRunnersPlace(): RunnersPlace {
  return useRouterState({ select: (state) => runnersPlaceOf(workspaceRelativePath(state.location.pathname)) });
}

/** Runners' addresses in the place the current page is in. */
export function useRunnersAt() {
  return runnersAt(useRunnersPlace());
}

/** The Plugins activity's copies of Runners' pages. */
export function runnersRoutes(parent: AnyRoute) {
  return [
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/runners",
      component: lazyRouteComponent(() => import("./runners-page"), "RunnersPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/runners/new",
      component: lazyRouteComponent(() => import("./add-runner-page"), "AddRunnerPage"),
    }),
    createRoute({
      getParentRoute: () => parent,
      path: "/plugins/runners/$runner",
      component: lazyRouteComponent(() => import("./runner-page"), "RunnerPage"),
    }),
  ] as const;
}
