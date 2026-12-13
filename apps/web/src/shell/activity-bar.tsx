import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ActivityIcon } from "@otterflo/ui/components/activity-icon";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { cn } from "@otterflo/ui/lib/utils";
import { at, type Target } from "@/lib/links";
import { activityBarOrder, type ActivityDefinition } from "./activity";
import { windowChrome, windowDragRegion } from "./window-chrome";

type ActivityTarget = Target & { hash?: string; search?: true; disabled?: boolean };

/**
 * The activity bar (W04; Paper "Left bar icons · first pass"): 60 wide on the sidebar gray. Each
 * item is its 24px icon over its name (10px), 52 wide, 4px apart. The icons are Otterflo's own
 * (lib/activity-icons.ts), Regular weight. The open activity is a tinted tile; its icon takes the
 * blue (the foreground in dark) and fills with a light tint of it, its name the same color at the same weight. Clicking the open activity again hides or shows its side panel. At the bottom,
 * `footer`: Running (every agent at work, features/runs), help and the workspace square (W75),
 * whose menu holds Settings, so bottom activities don't get a button of their own.
 *
 * The side panel's button is never here (the founder, 2026-12-13): an open panel has it before its
 * title, a closed one at the start of the top row of the pane beside the bar (LeadingPanelToggle).
 * The bar's first 40px always hold the Mac's traffic lights or the Otterflo face, so its activities
 * never move.
 */
export function ActivityBar({
  activities,
  activeId,
  onToggleSidePanel,
  targetFor,
  footer,
}: {
  activities: readonly ActivityDefinition[];
  activeId: string | null;
  onToggleSidePanel: () => void;
  /** Outside a workspace, supply local destinations instead of workspace links. */
  targetFor?: (activity: ActivityDefinition) => ActivityTarget;
  footer?: ReactNode;
}) {
  const chrome = windowChrome();
  const lights = chrome === "mac";
  const { top } = activityBarOrder(activities);
  const item = (activity: ActivityDefinition) => (
    <ActivityBarItem
      key={activity.id}
      activity={activity}
      target={targetFor?.(activity)}
      active={activity.id === activeId}
      onToggleSidePanel={onToggleSidePanel}
    />
  );
  return (
    <nav
      aria-label="Activities"
      className={cn(
        "relative flex w-[60px] shrink-0 flex-col items-center justify-between bg-sidebar pb-2",
        // In the Mac app the traffic lights run past the bar's edge on the top row (TRAFFIC_LIGHTS
        // end 66 px in), so the edge starts below that row: no line under the buttons, and the row
        // reads as one title bar with the header beside it.
        // The edge sits just outside the 60px, so the 52px items keep 4px on both sides (and 4px above).
        "after:pointer-events-none after:absolute after:top-10 after:-right-px after:bottom-0 after:z-10 after:w-px after:bg-border",
      )}
    >
      <div className="flex min-h-0 w-full flex-col items-center">
        {/* The Mac app's traffic lights sit on this row, which moves the window; nothing is drawn on it. */}
        {lights ? (
          <div {...windowDragRegion()} className="h-10 w-full shrink-0 border-b border-border select-none" />
        ) : (
          <div {...windowDragRegion()} className="flex h-10 w-full shrink-0 items-center justify-center border-b border-border select-none">
            <OtterMark size={24} className="pointer-events-none text-muted-foreground" />
          </div>
        )}
        {/* 4px under the top row, as on each side of the 52px items in the 60px bar. */}
        <div className="flex min-h-0 w-full flex-col items-center gap-1 overflow-y-auto pt-1 [scrollbar-width:none]">{top.map(item)}</div>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-2">{footer}</div>
    </nav>
  );
}

/** An activity bar item: icon over name, 52 wide, tinted while open (`data-active`). Other items in the bar use it too. */
export const activityItemClass = cn(
  "flex w-[52px] flex-col items-center gap-1 rounded-lg px-0.5 pt-2 pb-1.5 text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground",
  "data-active:bg-tint data-active:text-selected-foreground data-active:hover:bg-tint data-active:focus-visible:bg-tint-hover",
);

function ActivityBarItem({
  activity,
  target = at.activity(activity.path),
  active,
  onToggleSidePanel,
}: {
  activity: ActivityDefinition;
  target?: ActivityTarget;
  active: boolean;
  onToggleSidePanel: () => void;
}) {
  return (
    <Link
      {...target}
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
