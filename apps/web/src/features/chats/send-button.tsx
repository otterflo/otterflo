import type { ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowUp02Icon, HugeiconsIcon, Shield01Icon } from "@otterflo/ui/lib/icons";
import { ariaKeyShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { STOP_SHORTCUT } from "./keys";
import type { StopBlock } from "./run-state";

/*
 * The round button at the end of the message box: Send, and Stop in its place while an agent works
 * and nothing is written. Gray while there is nothing to send, and while Stop isn't this person's to
 * press; it never fades.
 */

const ROUND =
  "flex size-[30px] shrink-0 items-center justify-center rounded-full bg-send text-send-foreground transition-colors outline-none hover:bg-send/85 focus-visible:bg-send/85 disabled:pointer-events-none disabled:bg-send-empty disabled:text-send-empty-foreground aria-disabled:cursor-default aria-disabled:bg-send-empty aria-disabled:text-send-empty-foreground @min-[600px]/composer:size-8";

export function SendButton({
  canSend,
  waiting = false,
  label = "Send",
  tip,
  onSend,
}: {
  canSend: boolean;
  /** The message is on its way, or goes once it can: it turns, and takes no second press. */
  waiting?: boolean;
  label?: string;
  /** Who gets it, and when. */
  tip: ReactNode;
  onSend: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<button type="button" aria-label={waiting ? "Sending" : label} aria-keyshortcuts="Enter" aria-busy={waiting || undefined} disabled={!canSend || waiting} onClick={onSend} className={ROUND} />}
      >
        {waiting ? <Spinner variant="current" aria-hidden /> : <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} aria-hidden className="size-4" />}
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-1.5">
        {tip}
        <Kbd keys="enter" />
      </TooltipContent>
    </Tooltip>
  );
}

const Square = () => <span aria-hidden className="size-[11px] shrink-0 rounded-[3px] bg-current" />;

/**
 * Stop, in Send's place while an agent runs and the box is empty (⌘. works all the while: the box
 * listens for it). For someone who may not stop the run (a member, on someone else's run) it shows
 * off, saying who can.
 */
export function StopButton({
  stopping,
  onStop,
  disabledReason,
  blockedBy,
  reasonId,
}: {
  stopping: boolean;
  /** `detail` counts the clicks: 2 is the second half of a double click, and a key that presses it has none. */
  onStop: (click: { detail: number }) => void;
  disabledReason?: string | null;
  /** Who can stop it instead: the popover that shows on hover. */
  blockedBy?: StopBlock | null;
  reasonId: string;
}) {
  const platform = useKbdPlatform();
  if (!disabledReason) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={<button type="button" aria-label="Stop the agent" aria-keyshortcuts={ariaKeyShortcut(STOP_SHORTCUT, platform)} aria-busy={stopping || undefined} disabled={stopping} onClick={onStop} className={ROUND} />}
        >
          {stopping ? <Spinner variant="current" aria-hidden /> : <Square />}
        </TooltipTrigger>
        <TooltipContent className="flex items-center gap-1.5">
          Stop the agent
          <Kbd keys={STOP_SHORTCUT} />
        </TooltipContent>
      </Tooltip>
    );
  }
  // Off, and still there for the keyboard and for screen readers, which get the reason as its
  // description. The hover goes to a plain wrapper, so that it says why.
  const off = (
    <button type="button" aria-label="Stop the agent" aria-disabled="true" aria-describedby={reasonId} className={cn(ROUND, "hover:bg-send-empty focus-visible:bg-secondary-hover")}>
      <Square />
    </button>
  );
  const reason = (
    <span id={reasonId} className="sr-only">
      {disabledReason}
    </span>
  );
  if (!blockedBy) {
    return (
      <>
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" />}>{off}</TooltipTrigger>
          <TooltipContent>{disabledReason}</TooltipContent>
        </Tooltip>
        {reason}
      </>
    );
  }
  return (
    <>
      <Popover>
        <PopoverTrigger openOnHover delay={150} nativeButton={false} render={<span className="inline-flex" />}>
          {off}
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-68 gap-2.5 p-3">
          <span className="text-sm font-semibold text-foreground">You can't stop {blockedBy.owner}'s run</span>
          <div className="flex flex-col gap-1.5">
            {blockedBy.people.map((person) => (
              <span key={person.name} className="flex items-center gap-2 text-xs">
                <Avatar size="2xs" className="size-4.5" aria-hidden>
                  <AvatarFallback className="text-[8px] leading-2.5">{initials(person.name)}</AvatarFallback>
                </Avatar>
                <span className="text-foreground">{person.name}</span>
                <span className="text-muted-foreground">{person.does}</span>
              </span>
            ))}
            <span className="flex items-center gap-2 text-xs">
              <span className="flex size-4.5 shrink-0 items-center justify-center">
                <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
              </span>
              <span className="text-foreground">Owners and admins</span>
            </span>
          </div>
          <span className="h-px shrink-0 bg-border" />
          <span className="text-xs text-muted-foreground">Your message sends when the run ends.</span>
        </PopoverContent>
      </Popover>
      {reason}
    </>
  );
}
