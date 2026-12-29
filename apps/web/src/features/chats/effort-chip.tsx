import { useState, type RefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { cn } from "@otterflo/ui/lib/utils";
import { EFFORTS, effortHints, effortLabels, isEffort } from "@/lib/effort";
import { BoxChevron, boxTrigger, useMenuPlace } from "./box-trigger";
import type { EffortChoice } from "./model-picker";

/**
 * How hard the built-in agent thinks, in the message box beside the model. Where the box has no room
 * for it (./fit-box.ts) it is only in the model's menu, which has it as well (./model-picker.tsx).
 */
export function EffortChip({ choice, returnFocus }: { choice: EffortChoice; returnFocus?: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false);
  const menu = useMenuPlace(open);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              ref={menu.trigger}
              aria-label={`Effort: ${effortLabels[choice.value]}`}
              className={cn(boxTrigger, "gap-2 px-1 group-data-[hide~=effort]/box-row:hidden @min-[600px]/composer:gap-1 @min-[600px]/composer:px-2")}
            />
          }
        >
          {effortLabels[choice.value]}
          <BoxChevron />
        </TooltipTrigger>
        <TooltipContent>How hard the agent thinks</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side={menu.side} align="end" style={menu.style} className="w-56" finalFocus={returnFocus}>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Effort</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={choice.value} onValueChange={(next) => isEffort(next) && choice.onChange(next)}>
            {EFFORTS.map((level) => (
              <DropdownMenuRadioItem key={level} value={level} closeOnClick className={cn(effortHints[level] && "h-auto py-1.5")}>
                <span className="flex min-w-0 flex-col">
                  <span>{effortLabels[level]}</span>
                  {effortHints[level] ? <span className="text-xs leading-4 text-muted-foreground">{effortHints[level]}</span> : null}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
