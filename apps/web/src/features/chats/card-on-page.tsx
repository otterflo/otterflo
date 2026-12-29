import { useNavigate } from "@tanstack/react-router";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn } from "@/lib/links";
import { approvalLabel } from "./approval-text";
import { openHere } from "./item-cards/item-card";
import type { Approval } from "./run-types";
import { WaitsFor } from "./waiting-card";

/**
 * A card that stands whole on the page beside the chat. Here it is only its question and whom it waits
 * for, so nobody answers the same thing in two places. A click goes to it there.
 */
export function CardOnPage({ approval, icon, viewerId }: { approval: Approval; icon: PartIcon; viewerId: string }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const page = at.inbox();
  const item = `approval:${approval.id}`;
  return (
    <ThingCard
      render={<a href={`${pathIn(workspace.slug, page)}?item=${encodeURIComponent(item)}`} />}
      onClick={(event) =>
        openHere(event as unknown as Parameters<typeof openHere>[0], () => {
          if (!goToCard(approval.id)) void navigate({ ...page, search: (previous: Record<string, unknown>) => ({ ...previous, item }) });
        })
      }
      icon={icon}
      title={approvalLabel(approval)}
      tags={
        <>
          <WaitsFor mine={approval.requestedFor.userId === viewerId} name={approval.requestedFor.name} />
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">Open</span>
        </>
      }
    />
  );
}

/** Brings the whole card into view and gives it the focus, so its keys work. False when it isn't on screen. */
function goToCard(id: string): boolean {
  const card = document.querySelector<HTMLElement>(`[data-approval-card="${CSS.escape(id)}"]`);
  card?.scrollIntoView({ block: "nearest" });
  card?.focus({ preventScroll: true });
  return Boolean(card);
}
