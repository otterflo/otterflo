import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { atTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import type { PluginRequest } from "../types";

/**
 * Somebody asked for an app: who, for which team folder and why, and the answer for who may give it. Who
 * asked sees theirs, and that it was declined once it is.
 */
export function RequestBanner({
  request,
  viewerId,
  canManage,
  declining,
  approving = false,
  onDecline,
  onApprove,
  className,
}: {
  request: PluginRequest;
  viewerId: string;
  canManage: boolean;
  declining: boolean;
  approving?: boolean;
  onDecline: () => void;
  onApprove: () => void;
  className?: string;
}) {
  const { workspace } = useActiveWorkspace();
  const now = useNow(60_000);
  const { requestedBy, team, reason, declinedAt, declinedBy } = request;
  const picture = useQuery(membersQuery(workspace.id)).data?.find((member) => member.userId === requestedBy.userId)?.image;
  const mine = requestedBy.userId === viewerId;
  return (
    <section aria-label="Request" data-request={request.id} className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl bg-muted py-3 pr-3.5 pl-4", className)}>
      <div className="flex min-w-0 flex-[1_1_260px] items-start gap-3">
        <Face aria-hidden name={requestedBy.name} picture={picture} size={28} />
        <div className="flex min-w-0 flex-1 flex-col text-sm">
          <p className="wrap-anywhere">
            {mine ? "You" : requestedBy.name || "Someone"} asked for {request.providerName}
            {team ? ` in ${team.name}` : null}
            <span className="text-muted-foreground"> {atTime(request.createdAt, now)}</span>
          </p>
          {reason ? <p className="wrap-anywhere text-muted-foreground">“{reason}”</p> : null}
        </div>
      </div>
      {declinedAt ? (
        <p className="shrink-0 text-sm text-muted-foreground">Declined{declinedBy && !mine ? ` by ${declinedBy.name}` : null}</p>
      ) : canManage ? (
        <span className="flex shrink-0 items-center gap-2">
          <Button size="sm" variant="ghost" loading={declining} disabled={approving} onClick={onDecline}>
            Decline
          </Button>
          <Button size="sm" variant="outline" loading={approving} disabled={declining} onClick={onApprove}>
            Approve
          </Button>
        </span>
      ) : mine ? (
        <p className="shrink-0 text-sm text-muted-foreground">Waiting for an owner or admin</p>
      ) : null}
    </section>
  );
}
