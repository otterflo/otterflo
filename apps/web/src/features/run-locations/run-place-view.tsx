import { toast } from "@otterflo/ui/components/sonner";
import { Button } from "@otterflo/ui/components/button";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { MainAnswer, OtherAnswer, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { useKeepWaiting, useMoveRun } from "./api";
import { PlaceMark } from "./place-picker";
import type { RunPlaceRow } from "./run-place-rows";
import type { PlaceKind, PlaceOffer } from "./types";
import { billingLine } from "./words";

const kindOf = (where: string): PlaceKind => (where === "cloud" ? "cloud" : (where.split(":")[0] as PlaceKind));

/*
 * A run waits for a computer that is away, and another place could take it now: where, and who pays
 * there. Run it there, or for one that was working Finish there (⌘↵), or Keep waiting.
 */
export function RunPlaceView({ item: { card }, line, onAnswered }: InboxViewProps<RunPlaceRow>) {
  const { workspace } = useActiveWorkspace();
  const move = useMoveRun(workspace.id);
  const keep = useKeepWaiting(workspace.id);
  const { answer, answering, state } = useAnswer(onAnswered);
  const { offers } = card.waiting;
  const [first] = offers;
  const verb = card.working ? "Finish" : "Run";
  const runThere = (offer: PlaceOffer) =>
    void answer(
      offer.where,
      async () => {
        await move.mutateAsync({ runId: card.runId, where: offer.where });
        toast.success(card.working ? `Finishing on ${offer.name}` : `Running on ${offer.name}`);
      },
      { failed: "Couldn't move the run" },
    );
  const keepWaiting = () => void answer("keep", () => keep.mutateAsync(card.runId), { failed: "Couldn't keep it waiting" });

  return (
    <ItemBody title={line.title} detail={[line.from, line.note].filter(Boolean).join(" · ")}>
      <ItemSheet>
        <p className="text-base leading-[26px] wrap-anywhere text-foreground">{card.message}</p>
        {offers.length ? (
          <ul aria-label="Where it could run now" className="flex flex-col divide-y divide-line-subtle border-y border-line-subtle">
            {offers.map((offer) => (
              <li key={offer.where} className="flex min-w-0 items-center gap-2.5 py-2">
                <PlaceMark place={{ kind: kindOf(offer.where), state: "ready" }} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm wrap-anywhere text-foreground">{offer.name}</span>
                  <span className="text-xs wrap-anywhere text-muted-foreground">{billingLine({ kind: kindOf(offer.where), billing: offer.billing }, { workspaceName: workspace.name })}</span>
                </div>
                {offer === first ? null : (
                  <Button variant="outline" {...state(offer.where)} onClick={() => runThere(offer)}>
                    {verb} there
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <ItemFooter note={card.working ? "Changes made there after it went away aren't on the new place yet." : "It starts on its own place when that comes back."}>
          {first ? (
            <MainAnswer {...state(first.where)} onClick={() => runThere(first)}>
              {offers.length > 1 ? `${verb} on ${first.name}` : card.working ? "Finish there" : "Run it there"}
            </MainAnswer>
          ) : null}
          <OtherAnswer {...state("keep")} disabled={answering !== null} onClick={keepWaiting}>
            Keep waiting
          </OtherAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}
