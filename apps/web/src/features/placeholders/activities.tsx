import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { SidebarHeader, SidebarTitle } from "@otterflo/ui/components/sidebar";
import { AlarmClockIcon, ConnectIcon, HugeiconsIcon, Search01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { defineActivity } from "@/shell/activity";

/*
 * Activities whose screens come next. Each keeps its place in the activity bar with an empty
 * side panel and main view. A screen replaces its entry in shell/registry.ts with its own
 * activity (docs/specs/web-shell.md).
 */

function placeholderPanel(title: string) {
  return function PlaceholderPanel() {
    return (
      <SidebarHeader>
        <SidebarTitle>{title}</SidebarTitle>
      </SidebarHeader>
    );
  };
}

/** An empty main view: the activity's icon and name. */
export function PlaceholderView({ title, icon }: { title: string; icon: IconSvgElement }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3.5 bg-background pb-16">
      <span className="flex size-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
        <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-[18px]" />
      </span>
      <div className="flex flex-col items-center gap-1">
        <h1 className="text-md font-semibold">{title}</h1>
        <p className="text-xs text-muted-foreground">Not built yet</p>
      </div>
    </div>
  );
}

function placeholderActivity(options: {
  id: string;
  label: string;
  icon: IconSvgElement;
  path: string;
  useBadge?: () => number | null | undefined;
}) {
  return defineActivity({
    ...options,
    sidePanel: placeholderPanel(options.label),
    routes: (parent: AnyRoute) => [
      createRoute({
        getParentRoute: () => parent,
        path: options.path,
        component: () => <PlaceholderView title={options.label} icon={options.icon} />,
      }),
    ],
  });
}

export const searchActivity = placeholderActivity({ id: "search", label: "Search", icon: Search01Icon, path: "/search" });

export const monitorsActivity = placeholderActivity({ id: "monitors", label: "Monitors", icon: AlarmClockIcon, path: "/monitors" });

export const connectionsActivity = placeholderActivity({
  id: "connections",
  label: "Connections",
  icon: ConnectIcon,
  path: "/connections",
});
