import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, Queue01Icon } from "@otterflo/ui/lib/icons";

/*
 * The composer while an agent works (contracts/agent-runs.md, "Messages while a run works"): Send
 * (↵) steers, so the agent reads the message after its current step, and this control beside it
 * (⌥↵) queues it as a follow-up, which runs after the agent's current work. Either way the run
 * goes on, and Stop stays where it is.
 */

export const SEND_NOW_TIP = "Send now: the agent reads it after its current step";
export const QUEUE_TIP = "Queue: runs after the current work";
/** For someone whose message can't go into the run at work (someone else's): it waits, then starts the next run, for them. */
export const HELD_TIP = "Send: it waits for this run to end, then starts the next run, for you";

export function QueueButton({ disabled, uploading, onQueue }: { disabled: boolean; uploading: boolean; onQueue: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon" aria-label="Queue for after this work" aria-keyshortcuts="Alt+Enter" disabled={disabled} onClick={onQueue} />}
      >
        <HugeiconsIcon icon={Queue01Icon} strokeWidth={1.5} />
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-1.5">
        {uploading ? "Queues once the files are uploaded" : QUEUE_TIP}
        <Kbd keys="alt+enter" />
      </TooltipContent>
    </Tooltip>
  );
}
