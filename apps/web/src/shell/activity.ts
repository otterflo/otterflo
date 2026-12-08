import type { AnyRoute } from "@tanstack/react-router";
import type { ComponentType } from "react";
import type { IconSvgElement } from "@otterflo/ui/lib/icons";

/**
 * An activity: one item in the activity bar, the side panel next to it, and the main views it
 * routes to. Screens add themselves to the app by adding one activity to `shell/registry.ts`.
 * docs/specs/web-shell.md explains how.
 */
export interface ActivityDefinition {
  /** Stable id, such as `chats`. Also the id of the activity's layout route. */
  id: string;
  /** Sentence case. The activity bar tooltip and the command palette use it. */
  label: string;
  /** The left-bar icon: one of our own (`@otterflo/ui/lib/activity-icons`), in Hugeicons' shape, so the palette can draw it too. */
  icon: IconSvgElement;
  /** Where the activity bar item goes, such as `/chats`. */
  path: string;
  /** `top` (default) or `bottom`. Settings is the only bottom item. */
  position?: "top" | "bottom";
  /**
   * `shell` (default): the main view sits between the activity bar, the side panel and the
   * status bar. `page`: the main view fills the window under the title bar, as Settings does.
   */
  placement?: "shell" | "page";
  /** A count on the activity bar item, such as the Inbox's pending approvals. */
  useBadge?: () => number | null | undefined;
  /** The side panel (280 wide by default), shown while one of the activity's routes is open. */
  sidePanel?: ComponentType;
  /**
   * The main views. `parent` is the activity's own pathless layout route; give each route
   * `getParentRoute: () => parent` and a path under `path`.
   */
  routes: (parent: AnyRoute) => readonly AnyRoute[];
}

/** Keeps an activity's literal types (handy for tests and for the registry list). */
export function defineActivity<const T extends ActivityDefinition>(activity: T): T {
  return activity;
}

/** The activity a route belongs to; the shell sets it on each activity's layout route. */
export interface ActivityStaticData {
  activity?: string;
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** The activity a route belongs to (shell/activity.ts). Set by the shell, not by screens. */
    activity?: string;
  }
}

/** Activities in activity bar order: top items, then bottom items, each in registry order. */
export function activityBarOrder<T extends Pick<ActivityDefinition, "position">>(activities: readonly T[]): {
  top: T[];
  bottom: T[];
} {
  return {
    top: activities.filter((activity) => (activity.position ?? "top") === "top"),
    bottom: activities.filter((activity) => activity.position === "bottom"),
  };
}

/** The activity whose route is open, from the matched routes' static data (deepest wins). */
export function activeActivityId(matches: ReadonlyArray<{ staticData?: ActivityStaticData }>): string | null {
  for (let i = matches.length - 1; i >= 0; i--) {
    const activity = matches[i]?.staticData?.activity;
    if (activity) return activity;
  }
  return null;
}

/** Checks the registry: ids unique, paths absolute and unique. Returns the problems found. */
export function registryProblems(activities: ReadonlyArray<Pick<ActivityDefinition, "id" | "path">>): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const activity of activities) {
    if (!/^[a-z][a-z0-9-]*$/.test(activity.id)) problems.push(`Activity id "${activity.id}" must be lower-case letters, digits and dashes.`);
    if (ids.has(activity.id)) problems.push(`Two activities use the id "${activity.id}".`);
    ids.add(activity.id);
    if (!activity.path.startsWith("/")) problems.push(`Activity "${activity.id}" needs an absolute path.`);
    if (paths.has(activity.path)) problems.push(`Two activities use the path "${activity.path}".`);
    paths.add(activity.path);
  }
  return problems;
}
