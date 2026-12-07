import { RunningItemView } from "@/features/runs/running-popover";
import { ActivityBar } from "./activity-bar";
import type { ActivityDefinition } from "./activity";
import { HelpMenu } from "./help-menu";
import { activities } from "./registry";

/** Each activity as the registry has it, with a fixed Inbox count, so the bar renders without a workspace. */
const withCounts: readonly ActivityDefinition[] = activities.map((activity) =>
  activity.useBadge ? { ...activity, useBadge: () => (activity.id === "inbox" ? 2 : null) } : activity,
);

function Bar({ activeId }: { activeId: string }) {
  return (
    <div className="flex h-[720px] overflow-hidden rounded-lg border border-border">
      <ActivityBar
        activities={withCounts}
        activeId={activeId}
        onToggleSidePanel={() => {}}
        footer={
          <>
            <RunningItemView summary={{ running: 2, waiting: 1, toReview: 3 }} />
            <HelpMenu />
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-foreground">A</span>
          </>
        }
      />
      <div className="w-40 bg-background" />
    </div>
  );
}

/** The activity bar with each kind of item open, for review (dev only: router.tsx's devRoutes). */
export function ActivityBarGallery() {
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="flex gap-6">
        <Bar activeId="files" />
        <Bar activeId="inbox" />
        <Bar activeId="tasks" />
      </div>
    </div>
  );
}
