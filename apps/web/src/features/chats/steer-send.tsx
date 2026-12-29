import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, Queue01Icon } from "@otterflo/ui/lib/icons";

/*
 * The message box while an agent works (contracts/agent-runs.md, "Messages while a run works"): Send
 * (↵) steers, so the agent reads the message after its current step, and this control beside it
 * (⌥↵) queues it as a follow-up, which runs after the agent's current work. Either way the run
 * goes on; ⌘. stops it, and so does Stop, which is there again once the box is empty.
 */

export const QUEUE_TIP = "Queue: runs after the current work";
/** For someone whose message can't go into the run at work (someone else's): it waits, then starts the next run, for them. */
export const HELD_TIP = "Send: it waits for this run to end, then starts the next run, for you";

/** What Send does with the message: who gets it, and when. */
export function sendTip({
  audience,
  running,
  heldForNext = false,
  atWork,
}: {
  /** Who gets it where other people write too: only the people, or the agent its words name as well. */
  audience: { people: boolean; agent: string } | null;
  running: boolean;
  heldForNext?: boolean;
  /** The agent at work, by name: a message sent now is for that one, whichever its words name. */
  atWork?: string | null;
}): string {
  if (audience?.people) return "Send to everyone here";
  if (running) return heldForNext ? HELD_TIP : `Send now: ${atWork ?? "the agent"} reads it after its current step`;
  return audience ? `Send to everyone here. ${audience.agent} answers` : "Send";
}

export function QueueButton({ disabled, onQueue }: { disabled: boolean; onQueue: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon" aria-label="Queue for after this work" aria-keyshortcuts="Alt+Enter" disabled={disabled} onClick={onQueue} className="shrink-0 rounded-full text-muted-foreground" />
        }
      >
        <HugeiconsIcon icon={Queue01Icon} strokeWidth={1.5} />
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-1.5">
        {QUEUE_TIP}
        <Kbd keys="alt+enter" />
      </TooltipContent>
    </Tooltip>
  );
}
