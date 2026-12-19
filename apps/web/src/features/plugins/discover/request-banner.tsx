import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { timeAgo } from "@/features/chats/format";
import type { PluginRequest } from "../types";

/**
 * P13's request: "Sam Taylor asked for HubSpot in Marketing · 2 days ago", the reason in quotes,
 * and Decline / Approve for owners and admins. The person who asked sees theirs, and Declined
 * once it is.
 */
export function RequestBanner({
  request,
  viewerId,
  canManage,
  declining,
  onDecline,
  onApprove,
}: {
  request: PluginRequest;
  viewerId: string;
  canManage: boolean;
  declining: boolean;
  onDecline: () => void;
  onApprove: () => void;
}) {
  const mine = request.requestedBy.userId === viewerId;
  const declined = !!request.declinedAt;
  return (
    <section
      aria-label="Request"
      data-request={request.id}
      className={cn("flex min-w-0 items-center gap-3 rounded-xl border px-3.5 py-3", declined ? "border-border bg-sidebar" : "border-warning/25 bg-warning/5")}
    >
      <span aria-hidden className={cn("flex size-[30px] shrink-0 items-center justify-center rounded-full border bg-background text-2xs font-semibold", declined ? "border-border text-muted-foreground" : "border-warning/25 text-warning")}>
        {initials(request.requestedBy.name || "?")}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <p className="truncate text-xs text-foreground">
          <span className="font-semibold">{mine ? "You" : request.requestedBy.name || "Someone"}</span>
          {` asked for ${request.providerName}${request.team ? ` in ${request.team.name}` : ""}`}
          <span className="text-muted-foreground"> · {timeAgo(request.createdAt)}</span>
        </p>
        {request.reason ? <p className="truncate text-xs text-muted-foreground">"{request.reason}"</p> : null}
      </div>
      {declined ? (
        <span className="shrink-0 text-[12px] leading-4 font-medium text-muted-foreground">
          Declined{request.declinedBy && !mine ? ` by ${request.declinedBy.name}` : ""}
        </span>
      ) : canManage ? (
        <>
          <Button size="sm" variant="outline" className="shrink-0 bg-background" loading={declining} onClick={onDecline}>
            Decline
          </Button>
          <Button size="sm" className="shrink-0 bg-foreground text-background hover:bg-foreground/90" onClick={onApprove}>
            Approve
          </Button>
        </>
      ) : mine ? (
        <span className="shrink-0 text-[12px] leading-4 font-medium text-warning">Waiting for an admin</span>
      ) : null}
    </section>
  );
}
