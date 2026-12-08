import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ActivityIcon } from "@otterflo/ui/components/activity-icon";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { activityBarOrder, type ActivityDefinition } from "./activity";

/**
 * The activity bar (W04; Paper "Left bar icons · first pass"): 60 wide on the sidebar gray. Each
 * item is its 24px icon over its name (10px), 52 wide, 4px apart. The icons are Otterflo's own
 * (lib/activity-icons.ts), Regular weight. The open activity is a tinted tile; its icon takes the
 * blue and fills with a light tint of it, its name the blue at the same weight. Clicking the open activity again hides or shows its side panel. At the bottom,
 * `footer`: Running (every agent at work, features/runs), help and the workspace square (W75),
 * whose menu holds Settings, so bottom activities don't get a button of their own.
 */
export function ActivityBar({
  activities,
  activeId,
  onToggleSidePanel,
  footer,
}: {
  activities: readonly ActivityDefinition[];
  activeId: string | null;
  onToggleSidePanel: () => void;
  footer?: ReactNode;
}) {
  const { top } = activityBarOrder(activities);
  const item = (activity: ActivityDefinition) => (
    <ActivityBarItem
      key={activity.id}
      activity={activity}
      active={activity.id === activeId}
      onToggleSidePanel={onToggleSidePanel}
    />
  );
  return (
    <nav
      aria-label="Activities"
      className="flex w-[60px] shrink-0 flex-col items-center justify-between border-r border-border bg-sidebar pt-1.5 pb-2"
    >
      <div className="flex flex-col items-center gap-1">{top.map(item)}</div>
      <div className="flex flex-col items-center gap-2">{footer}</div>
    </nav>
  );
}

/** An activity bar item: icon over name, 52 wide, tinted while open (`data-active`). Other items in the bar use it too. */
export const activityItemClass = cn(
  "flex w-[52px] flex-col items-center gap-1 rounded-lg px-0.5 pt-2 pb-1.5 text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground",
  "data-active:bg-tint data-active:text-tint-foreground data-active:hover:bg-tint data-active:focus-visible:bg-tint-hover",
);

function ActivityBarItem({
  activity,
  active,
  onToggleSidePanel,
}: {
  activity: ActivityDefinition;
  active: boolean;
  onToggleSidePanel: () => void;
}) {
  return (
    <Link
      {...at.activity(activity.path)}
      aria-current={active ? "page" : undefined}
      data-active={active ? "" : undefined}
      onClick={(event) => {
        if (!active || !activity.sidePanel) return;
        event.preventDefault();
        onToggleSidePanel();
      }}
      className={activityItemClass}
    >
      <span className="relative flex">
        <ActivityIcon icon={activity.icon} open={active} aria-hidden className="size-6" />
        {activity.useBadge ? <ActivityBadge useBadge={activity.useBadge} onTint={active} /> : null}
      </span>
      <span className={"max-w-full truncate text-[10px] leading-[13px] font-medium"}>{activity.label}</span>
    </Link>
  );
}

/** The count on an item's icon: blue with a 2px ring in the color behind it, 10px bold. */
function ActivityBadge({ useBadge, onTint }: { useBadge: () => number | null | undefined; onTint: boolean }) {
  const count = useBadge();
  if (!count) return null;
  return (
    <span
      aria-label={`${count} new`}
      className={cn(
        "absolute -top-1.5 left-4 flex h-4 min-w-4 items-center justify-center rounded-[6px] border-2 bg-primary px-1 text-[10px] leading-3 font-bold text-primary-foreground tabular-nums",
        onTint ? "border-tint" : "border-sidebar",
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
