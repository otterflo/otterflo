import { useId } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { CheckListIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { PLAN_FIRST_HINT, type PlanFirstChoice } from "./plan-first";

/*
 * "Plan first" beside the composer's agent menu (./plan-first.ts): a toggle, tinted while on. Its
 * label keeps its weight either way. Where the message's run goes can't plan first (a person's own
 * Mac, server or cloud machine), it shows off, and hovering it says why.
 */

const BUTTON =
  "gap-1 px-1.5 text-xs text-muted-foreground aria-pressed:bg-tint aria-pressed:text-tint-foreground aria-pressed:hover:bg-tint/80 aria-pressed:focus-visible:bg-tint/80";
/** The hint is a sentence: it wraps instead of running out of the tooltip. */
const TIP = "h-auto max-w-64 py-1.5 whitespace-normal";

export function PlanFirstToggle({ choice }: { choice: PlanFirstChoice }) {
  const reasonId = useId();
  const blocked = choice.blocked ?? null;
  const label = (
    <>
      <HugeiconsIcon icon={CheckListIcon} strokeWidth={1.75} data-icon="inline-start" />
      Plan first
    </>
  );
  if (blocked) {
    // A disabled button takes no pointer, so the hover goes to a plain wrapper; keyboard and screen
    // reader users get the reason as the button's description.
    return (
      <>
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" />}>
            <Button variant="ghost" size="sm" aria-pressed={false} disabled focusableWhenDisabled aria-describedby={reasonId} className={BUTTON}>
              {label}
            </Button>
          </TooltipTrigger>
          <TooltipContent className={TIP}>{blocked}</TooltipContent>
        </Tooltip>
        <span id={reasonId} className="sr-only">
          {blocked}
        </span>
      </>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="sm" aria-pressed={choice.on} onClick={() => choice.onChange(!choice.on)} className={BUTTON} />}>
        {label}
      </TooltipTrigger>
      <TooltipContent className={TIP}>{PLAN_FIRST_HINT}</TooltipContent>
    </Tooltip>
  );
}
