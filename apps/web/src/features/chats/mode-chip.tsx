import type { RefObject } from "react";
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
import { ArrowDown01Icon, CheckListIcon, FlashIcon, HugeiconsIcon, MessageQuestionIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isChatMode, MODE_HINTS, MODE_LABELS, type ChatMode } from "./mode";

/*
 * The composer's mode (./mode.ts): Auto, Ask or Plan first for the message's run, one line each.
 * The trigger names the mode the message goes with, tinted while it isn't Auto; its label keeps
 * its weight either way. A mode that can't run where the run goes is off, with the reason under
 * its line, and the message goes in Auto.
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

const TRIGGER =
  "flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-sm text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-accent aria-expanded:text-foreground data-[mode=ask]:bg-tint data-[mode=ask]:text-tint-foreground data-[mode=plan_first]:bg-tint data-[mode=plan_first]:text-tint-foreground";

export function ModeChip({ choice, disabled, returnFocus }: { choice: ModeChoice; disabled?: boolean; returnFocus?: RefObject<HTMLElement | null> }) {
  // The mode the message goes with: the one picked, unless it isn't offered or can't run where the run goes.
  const offered = choice.modes.includes(choice.value);
  const reason = offered ? choice.blocked(choice.value) : null;
  const shown: ChatMode = offered && !reason ? choice.value : "auto";
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              disabled={disabled}
              data-mode={shown}
              aria-label={`Mode: ${MODE_LABELS[shown]}`}
              className={TRIGGER}
            />
          }
        >
          <HugeiconsIcon icon={MODE_ICONS[shown]} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <span className="@max-[30rem]/composer:sr-only">{MODE_LABELS[shown]}</span>
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
        </TooltipTrigger>
        <TooltipContent className="h-auto max-w-64 py-1.5 whitespace-normal">{reason ? `${MODE_LABELS[choice.value]} is off here. ${reason}` : MODE_HINTS[shown]}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="end" className="w-80" finalFocus={returnFocus}>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Mode</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={shown} onValueChange={(next) => isChatMode(next) && choice.onChange(next)}>
            {choice.modes.map((mode) => {
              const off = choice.blocked(mode);
              return (
                <DropdownMenuRadioItem key={mode} value={mode} disabled={off !== null} closeOnClick className="h-auto items-start gap-2 py-1.5 data-disabled:opacity-100">
                  <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                    <HugeiconsIcon icon={MODE_ICONS[mode]} strokeWidth={1.5} className={cn(off && "text-muted-foreground/60")} />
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
