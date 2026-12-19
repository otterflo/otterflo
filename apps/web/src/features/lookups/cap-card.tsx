import { cn } from "@otterflo/ui/lib/utils";
import { capLabel, lookupsCount, moneyLabel } from "./format";
import { capShare } from "./model";
import type { LookupsOverview } from "./types";

/**
 * P9's monthly cap: "$11.62 of a $50 cap this month · 3,461 lookups", the bar, and what happens
 * at the cap. Without a cap: "$11.62 this month · 3,461 lookups" and Set a cap. Only owners
 * change the cap (`onChange` is left out for everyone else).
 */
export function CapCard({ cap, onChange }: { cap: LookupsOverview["cap"]; onChange?: () => void }) {
  const share = capShare(cap);
  const capped = cap.monthlyCapCents !== null;
  return (
    <section aria-label="This month's lookups" className="flex flex-col gap-2.5 rounded-[10px] border border-border bg-card p-3.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-[22px] leading-7 font-semibold tracking-[-0.02em] text-foreground tabular-nums">{moneyLabel(cap.spentCents)}</span>
        <span className="min-w-0 flex-1 text-[13px] leading-[18px] text-muted-foreground">
          {capped ? `of a ${capLabel(cap.monthlyCapCents ?? 0)} cap this month` : "this month"} · {cap.calls === 0 ? "no lookups yet" : lookupsCount(cap.calls)}
        </span>
        {onChange ? (
          <button
            type="button"
            onClick={onChange}
            className="rounded-sm text-[13px] leading-[18px] font-medium text-primary outline-none hover:text-primary-hover focus-visible:text-primary-hover focus-visible:underline"
          >
            {capped ? "Change cap" : "Set a cap"}
          </button>
        ) : null}
      </div>
      {share !== null ? (
        <div
          role="meter"
          aria-label="Spent of the monthly cap"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
          aria-valuetext={`${Math.round(share * 100)}% of the cap`}
          className="flex h-1.5 overflow-clip rounded-full bg-muted"
        >
          <div className={cn("h-1.5 rounded-full", share >= 1 ? "bg-destructive" : share >= 0.8 ? "bg-warning" : "bg-primary")} style={{ width: `${Math.max(share * 100, share > 0 ? 1 : 0)}%` }} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {capped ? "At the cap, lookups stop until the 1st and agents say why. Charged at cost from the workspace balance." : "No monthly cap. Charged at cost from the workspace balance."}
      </p>
    </section>
  );
}

