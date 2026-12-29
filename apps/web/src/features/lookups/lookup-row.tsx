import type { ReactNode, Ref } from "react";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { useView } from "@/lib/theme/view";
import { countLabel, priceWords } from "./format";
import { LookupMark, OnOff, UnavailableTag } from "./lookup-bits";
import { PlatformLogos } from "./platform-logos";
import type { LookupRow as LookupRowData } from "./types";

export interface LookupRowProps {
  row: LookupRowData;
  /** Its category is off: it is grayed, and its own switch still works. */
  categoryOff: boolean;
  canManage: boolean;
  /** `?lookup=` names it. */
  highlighted?: boolean;
  onToggle: (on: boolean) => void;
  /** Who answers it (`AnsweredBy`). Under the words without room beside them. */
  answer: ReactNode;
  ref?: Ref<HTMLLIElement>;
}

/**
 * One lookup, in a card of them: what it finds and what that costs, who answers it, and its switch. One that
 * can't be used here says so instead. With More detail it also shows the sites it reads and how often it ran.
 */
export function LookupRow({ row, categoryOff, canManage, highlighted = false, onToggle, answer, ref }: LookupRowProps) {
  const detailed = useView() === "detailed";
  const dim = !row.on || !row.available || categoryOff;
  const facts = [row.available ? priceWords(row.price) : null, detailed && row.monthCalls > 0 ? `${countLabel(row.monthCalls)} this month` : null].filter(Boolean);
  return (
    <li
      ref={ref}
      id={`lookup-${row.id}`}
      data-lookup={row.id}
      data-state={!row.available ? "unavailable" : row.on ? "on" : "off"}
      onPointerEnter={showCutText}
      className={cn("flex min-h-14 items-center gap-3 border-t border-line-subtle px-3.5 py-2 transition-colors duration-700 first:border-t-0", highlighted && "bg-tint")}
    >
      <LookupMark id={row.id} off={dim} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
        <div className="min-w-0 flex-[1_1_210px]">
          <div {...CUT} className={cn("truncate text-[15px] leading-5", dim ? "text-muted-foreground" : "text-foreground")}>
            {row.title}
          </div>
          <div className="flex min-w-0 items-center gap-[5px] text-[12px] leading-4 text-muted-foreground">
            <span {...CUT} className="min-w-0 truncate">
              {row.summary}
            </span>
            {facts.map((fact) => (
              <span key={fact} className="flex shrink-0 items-center gap-[5px] tabular-nums">
                <span aria-hidden className="size-[3px] rounded-full bg-current opacity-50" />
                <span className="sr-only">, </span>
                {fact}
              </span>
            ))}
          </div>
        </div>
        {detailed ? <PlatformLogos platforms={row.platforms} max={4} size={14} /> : null}
        {/* Its words line up with the ones over it where it stands under them. */}
        <div className="-mx-1.5 flex max-w-full min-w-0 empty:hidden">{answer}</div>
      </div>
      {row.available ? <OnOff label={row.title} on={row.on} canManage={canManage} onChange={onToggle} /> : <UnavailableTag reason={row.reason} />}
    </li>
  );
}
