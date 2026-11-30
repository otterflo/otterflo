import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { activityBarOrder, type ActivityDefinition } from "./activity";

/**
 * The activity bar (W04): 44 wide on the sidebar gray, 32px items with 22px muted icons, 8px
 * apart. The open activity is tinted with an indigo icon. Clicking the open activity again hides
 * or shows its side panel. At the bottom, `footer`: help and the workspace square (W75), whose
 * menu holds Settings, so bottom activities don't get a button of their own.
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
      className="flex w-11 shrink-0 flex-col items-center justify-between border-r border-border bg-sidebar pt-1.5 pb-2"
    >
      <div className="flex flex-col items-center gap-2">{top.map(item)}</div>
      <div className="flex flex-col items-center gap-2">{footer}</div>
    </nav>
  );
}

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
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            {...at.activity(activity.path)}
            aria-label={activity.label}
            aria-current={active ? "page" : undefined}
            data-active={active ? "" : undefined}
            onClick={(event) => {
              if (!active || !activity.sidePanel) return;
              event.preventDefault();
              onToggleSidePanel();
            }}
            className={cn(
              "relative flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground",
              "data-active:bg-tint data-active:text-tint-foreground data-active:hover:bg-tint data-active:focus-visible:bg-tint-hover",
            )}
          />
        }
      >
        <HugeiconsIcon icon={activity.icon} strokeWidth={1.5} aria-hidden className="size-[22px]" />
        {activity.useBadge ? <ActivityBadge useBadge={activity.useBadge} /> : null}
      </TooltipTrigger>
      <TooltipContent side="right">{activity.label}</TooltipContent>
    </Tooltip>
  );
}

/** The count over an item: indigo with a 2px ring in the bar's gray, 10px bold. */
function ActivityBadge({ useBadge }: { useBadge: () => number | null | undefined }) {
  const count = useBadge();
  if (!count) return null;
  return (
    <span
      aria-label={`${count} new`}
      className="absolute -top-0.5 left-[18px] flex h-4 min-w-4 items-center justify-center rounded-[6px] border-2 border-sidebar bg-primary px-1 text-[10px] leading-3 font-bold text-primary-foreground tabular-nums"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
