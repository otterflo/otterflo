import { useEffect, type ComponentType } from "react";
import { CatchBoundary, type ErrorComponentProps } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { followConnection, NOTICE, sayOffline, tryAgain } from "./page-code";

const never = () => null;

/**
 * What features add to the frame (./registry.ts: what opens over every screen, the cards beside the page
 * and the statuses), each by itself: one that fails says so in a notice, and the app goes on without it.
 */
export function FrameParts({ parts = [] }: { parts?: readonly ComponentType[] }) {
  return parts.map((Part, index) => (
    <CatchBoundary key={index} getResetKey={never} errorComponent={PartFailed}>
      <Part />
    </CatchBoundary>
  ));
}

/** Often its code couldn't be fetched, as for the first new task of the day while offline. So it has another go once there is a connection. */
function PartFailed({ reset }: ErrorComponentProps) {
  useEffect(() => {
    if (navigator.onLine) toast.error("Something went wrong", { id: NOTICE, duration: Number.POSITIVE_INFINITY, action: { label: "Try again", onClick: tryAgain } });
    else sayOffline();
    return followConnection(async () => reset(), never);
  }, [reset]);
  return null;
}
