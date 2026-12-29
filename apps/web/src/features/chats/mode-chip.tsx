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
import { CheckListIcon, FlashIcon, HugeiconsIcon, MessageQuestionIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { BoxChevron, boxTrigger, useMenuPlace } from "./box-trigger";
import { isChatMode, MODE_HINTS, MODE_LABELS, type ChatMode } from "./mode";

/*
 * The mode in the message box (./mode.ts): Auto, Ask or Plan first for the message's run, one line
 * each. The trigger names the mode the message goes with, tinted while it isn't Auto; its label keeps
 * its weight either way, and is the first word to go where the box is narrow (./fit-box.ts): the icon
 * says it then, with a tooltip. A mode that can't run where the run goes is off, with the reason
 * under its line, and the message goes in Auto.
 */

export const MODE_ICONS: Record<ChatMode, IconSvgElement> = { auto: FlashIcon, ask: MessageQuestionIcon, plan_first: CheckListIcon };

export interface ModeChoice {
  /** The mode picked for this chat. */
  value: ChatMode;
  onChange: (mode: ChatMode) => void;
  /** The modes the server takes (./mode.ts, `offeredModes`), in the menu's order. */
  modes: readonly ChatMode[];
  /** Why a mode can't run where the message's run goes; null where it can. */
  blocked: (mode: ChatMode) => string | null;
}

const TRIGGER = cn(
  boxTrigger,
  "gap-1.5 px-1 @min-[600px]/composer:px-2 data-[mode=ask]:bg-tint data-[mode=ask]:text-tint-foreground data-[mode=plan_first]:bg-tint data-[mode=plan_first]:text-tint-foreground",
  // On its tint it isn't bare any more: a little room around the icon where that stands alone.
  "data-[mode=ask]:px-2 data-[mode=plan_first]:px-2",
);

export function ModeChip({ choice, returnFocus }: { choice: ModeChoice; returnFocus?: RefObject<HTMLElement | null> }) {
  // The mode the message goes with: the one picked, unless it isn't offered or can't run where the run goes.
  const offered = choice.modes.includes(choice.value);
  const reason = offered ? choice.blocked(choice.value) : null;
  const shown: ChatMode = offered && !reason ? choice.value : "auto";
  const [open, setOpen] = useState(false);
  const menu = useMenuPlace(open);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger ref={menu.trigger} data-mode={shown} aria-label={`Mode: ${MODE_LABELS[shown]}`} className={TRIGGER} />
          }
        >
          <HugeiconsIcon icon={MODE_ICONS[shown]} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" />
          <span className="group-data-[hide~=mode]/box-row:hidden">{MODE_LABELS[shown]}</span>
          <BoxChevron className="group-data-[hide~=mode]/box-row:hidden" />
        </TooltipTrigger>
        <TooltipContent>
          {reason ? `${MODE_LABELS[choice.value]} is off here. ${reason}` : `${MODE_LABELS[shown]}. ${MODE_HINTS[shown]}`}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side={menu.side} align="start" style={menu.style} className="w-80" finalFocus={returnFocus}>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Mode</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={shown} onValueChange={(next) => isChatMode(next) && choice.onChange(next)}>
            {choice.modes.map((mode) => {
              const off = choice.blocked(mode);
              return (
                <DropdownMenuRadioItem key={mode} value={mode} disabled={off !== null} closeOnClick className="h-auto items-start gap-2 py-1.5 data-disabled:opacity-100">
                  <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                    <HugeiconsIcon icon={MODE_ICONS[mode]} strokeWidth={1.5} className={cn(off && "text-line-number")} />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className={cn("leading-5", off && "text-muted-foreground")}>{MODE_LABELS[mode]}</span>
                    <span className="text-xs leading-4 text-muted-foreground">{MODE_HINTS[mode]}</span>
                    {off ? <span className="pt-0.5 text-xs leading-4 text-muted-foreground">{off}</span> : null}
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
