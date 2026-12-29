import { DetailLine } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { cn } from "@otterflo/ui/lib/utils";
import { callsCount, capLabel, moneyLabel, resetDay } from "./format";
import { capShare } from "./model";
import type { LookupsOverview } from "./types";

/** From here on the line says how much is left. */
const NEAR = 0.8;

/**
 * What lookups cost this month, against the most they may: "$11.62 of $50 this month · 3,461 calls". Near the
 * cap it says how much is left, and at the cap that they stopped, and until when. Only an owner changes the cap
 * (`onChange` is left out for everyone else).
 */
export function CapLine({ cap, resetsAt, onChange, className }: { cap: LookupsOverview["cap"]; resetsAt: string; onChange?: () => void; className?: string }) {
  const share = capShare(cap);
  const most = cap.monthlyCapCents;
  const full = share !== null && share >= 1;
  return (
    <DetailLine role="group" aria-label="What lookups cost" className={cn("text-sm", className)}>
      <span className="flex items-center gap-2.5">
        {share !== null ? <CapMeter share={share} /> : null}
        <span className="tabular-nums">{most === null ? `${moneyLabel(cap.spentCents)} this month` : `${moneyLabel(cap.spentCents)} of ${capLabel(most)} this month`}</span>
      </span>
      {full ? <Tag tone="red">At the cap</Tag> : null}
      {full ? <span>Lookups are stopped until {resetDay(resetsAt)}</span> : null}
      {!full && share !== null && share >= NEAR && most !== null ? <span className="tabular-nums">{moneyLabel(most - cap.spentCents)} left</span> : null}
      <span className="tabular-nums">{cap.calls === 0 ? "Nothing looked up yet" : callsCount(cap.calls)}</span>
      {most === null ? <span>No cap</span> : null}
      {onChange ? (
        <button data-slot="change-cap" type="button" onClick={onChange} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
          {most === null ? "Set a cap" : "Change cap"}
        </button>
      ) : null}
    </DetailLine>
  );
}

/** How much of the cap is spent. It keeps the main color until it is full. */
function CapMeter({ share }: { share: number }) {
  const percent = Math.round(share * 100);
  return (
    <span
      role="meter"
      aria-label="Spent of the monthly cap"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}% of the cap`}
      className="flex h-1.5 w-16 shrink-0 overflow-clip rounded-full bg-meter-track"
    >
      <span className={cn("rounded-full", share >= 1 ? "bg-destructive" : "bg-primary")} style={{ width: `${Math.max(share * 100, share > 0 ? 6 : 0)}%` }} />
    </span>
  );
}
