import type { ReactElement, Ref } from "react";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { answererName, priceLines } from "./format";
import { LookupSwitch } from "./lookup-bits";
import { lookupIcon } from "./lookup-icons";
import { PlatformLogos } from "./platform-logos";
import type { LookupRow as LookupRowData } from "./types";

/** The table's columns, shared by its header and rows so they line up. */
export const COLUMNS = {
  from: "hidden w-[150px] shrink-0 @xl:flex",
  price: "w-28 shrink-0 whitespace-nowrap",
  on: "flex w-10 shrink-0 justify-end",
} as const;

/** P10's column names. */
export function LookupTableHeader() {
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-4 border-b border-border px-3.5 text-xs text-muted-foreground" aria-hidden>
      <span className="flex-1">Lookup</span>
      <span className={COLUMNS.from}>From</span>
      <span className={COLUMNS.price}>Per call</span>
      <span className={cn(COLUMNS.on, "text-right")}>On</span>
    </div>
  );
}

export interface LookupRowProps {
  row: LookupRowData;
  /** Its category is off: the row is grayed, its own switch still settable. */
  categoryOff: boolean;
  canManage: boolean;
  /** `?lookup=` names it. */
  highlighted?: boolean;
  onToggle: (on: boolean) => void;
  /** The P11 menu around its trigger (the strip's Change); the row draws the trigger. */
  menu: (trigger: ReactElement) => ReactElement;
  ref?: Ref<HTMLLIElement>;
}

/**
 * One lookup (P10, P11): its icon, title and summary, the platforms it reads, the price per call
 * and its switch. Off with a plugin answering instead: the strip "Your Hootsuite plugin answers
 * this instead · Change". Not available here: "Coming soon", its switch disabled.
 */
export function LookupRow({ row, categoryOff, canManage, highlighted = false, onToggle, menu, ref }: LookupRowProps) {
  const unavailable = !row.available;
  const dim = !row.on || unavailable || categoryOff;
  const price = priceLines(unavailable ? null : row.price);
  const showStrip = row.available && !row.on && (row.answeredBy !== null || canManage);
  return (
    <li
      ref={ref}
      id={`lookup-${row.id}`}
      data-lookup={row.id}
      data-state={unavailable ? "unavailable" : row.on ? "on" : "off"}
      className={cn("flex flex-col gap-2 border-b border-border px-3.5 transition-colors duration-700 last:border-b-0", showStrip ? "pt-2.5 pb-3" : "", highlighted && "bg-tint/60")}
    >
      <div className={cn("flex items-center gap-4", showStrip ? "" : "h-14")}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
            <HugeiconsIcon icon={lookupIcon(row.id)} strokeWidth={1.75} className={cn("size-4", dim ? "text-muted-foreground" : "text-foreground")} />
          </span>
          <div className="flex min-w-0 flex-col gap-px">
            <span className="flex min-w-0 items-center gap-2">
              <span className={cn("truncate text-sm font-medium", dim ? "text-muted-foreground" : "text-foreground")}>{row.title}</span>
              {unavailable ? (
                <span className="shrink-0 rounded-[4px] bg-subtle px-[5px] text-[11px] leading-4 font-medium text-muted-foreground">
                  {row.reason === "paused" ? "Not available right now" : "Coming soon"}
                </span>
              ) : null}
            </span>
            <span className="truncate text-xs text-muted-foreground">{row.summary}</span>
          </div>
        </div>
        <span className={cn(COLUMNS.from, "items-center")}>
          <PlatformLogos platforms={row.platforms} max={6} size={14} gap={3} dim={dim} />
        </span>
        <span className={cn(COLUMNS.price, "flex flex-col gap-px tabular-nums")}>
          <span className={cn("text-[13px] leading-[18px]", dim ? "text-muted-foreground" : "text-foreground")}>{price.price}</span>
          {price.most ? <span className="text-xs text-muted-foreground">{price.most}</span> : null}
        </span>
        <span className={COLUMNS.on}>
          <LookupSwitch label={`${row.title} on`} checked={row.on && !unavailable} disabled={unavailable} canManage={canManage} onCheckedChange={onToggle} />
        </span>
      </div>
      {showStrip ? <AnsweredStrip row={row} canManage={canManage} menu={menu} /> : null}
    </li>
  );
}

function AnsweredStrip({ row, canManage, menu }: { row: LookupRowData; canManage: boolean; menu: (trigger: ReactElement) => ReactElement }) {
  const answered = row.answeredBy;
  const change = (
    <button
      type="button"
      className="shrink-0 rounded-sm text-[13px] leading-[18px] font-medium text-primary outline-none hover:text-primary-hover focus-visible:text-primary-hover focus-visible:underline"
      aria-label={`Change what answers ${row.title} instead`}
    >
      Change
    </button>
  );
  return (
    <div data-slot="answered-by" className={cn("ml-[38px] flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5", answered ? "bg-tint" : "bg-muted/60")}>
      {answered ? (
        <>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2.4} aria-hidden className="size-[13px] shrink-0 text-primary" />
          <ProviderTile provider={answered.provider} size={16} className="overflow-hidden rounded-[4px]" />
          <span title={answererName(answered)} className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-foreground">
            Your <span className="font-medium">{answered.providerName}</span> plugin answers this instead
          </span>
        </>
      ) : (
        <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] text-muted-foreground">Agents skip it and say it's off</span>
      )}
      {canManage ? menu(change) : null}
    </div>
  );
}
